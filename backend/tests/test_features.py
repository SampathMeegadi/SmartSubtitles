"""Gender-matched voices, emotions, sound events/lyrics, any-platform URLs, cloning consent."""

import asyncio

import numpy as np
import pytest

from app.config import get_settings
from app.services import breaker, downloader, gemini, gender, speech, subtitles
from app.services.pipeline import clean_segments, clean_speakers
from app.services.voice_style import VoiceSpec


# ------------------------------------------------------------------ events, lyrics, emotion
def test_events_keep_no_words_and_lyrics_get_markers():
    segs = clean_segments([
        {"speaker": "S1", "start": 0, "end": 2, "type": "event", "event": "Music", "native": "la la", "emotion": "happy"},
        {"speaker": "S1", "start": 2, "end": 4, "type": "lyrics", "native": "పాట", "roman": "paata", "emotion": "loving"},
        {"speaker": "S1", "start": 4, "end": 5, "type": "event", "event": "giggle-snort", "native": ""},
        {"speaker": "S1", "start": 5, "end": 6, "type": "speech", "native": "hi", "emotion": "furious"},
    ])
    assert segs[0]["native"] == "[music]" and segs[0]["translation"] is None  # never invent words for sounds
    assert segs[2]["event"] == "other"  # unknown event label normalized
    assert segs[3]["emotion"] == "neutral"  # unknown emotion normalized
    srt = subtitles.to_srt(segs, "roman")
    assert "[music]" in srt and "♪ paata ♪" in srt


def test_speakers_exclude_event_only_labels():
    segs = clean_segments([
        {"speaker": "Speaker 1", "start": 0, "end": 1, "native": "a"},
        {"speaker": "Background", "start": 1, "end": 2, "type": "event", "event": "applause", "native": ""},
    ])
    sp = clean_speakers([{"label": "Speaker 1", "gender": "male"}, {"label": "Background", "gender": "female"}], segs)
    assert sp == [{"label": "Speaker 1", "gender": "male"}]


# ------------------------------------------------------------------ gender
def _tone(hz: float, seconds=2.0, sr=16000):
    t = np.arange(int(seconds * sr)) / sr
    return (0.5 * np.sin(2 * np.pi * hz * t)).astype(np.float32)


@pytest.mark.parametrize("hz,expected", [(110, "male"), (130, "male"), (210, "female"), (240, "female"), (160, "unknown")])
def test_pitch_gender(hz, expected):
    assert gender.classify(gender.median_f0(_tone(hz))) == expected


def test_silence_is_unknown():
    assert gender.classify(gender.median_f0(np.zeros(32000, dtype=np.float32))) == "unknown"


# ------------------------------------------------------------------ voice styles
def test_gender_picks_matching_voices_and_distinct_same_gender_voices():
    assert speech.edge_voice("telugu", "male") == "te-IN-MohanNeural"
    assert speech.edge_voice("telugu", "female") == "te-IN-ShrutiNeural"
    from app.services.voice_style import GEMINI_VOICES

    m1, m2 = VoiceSpec("male", voice_index=0), VoiceSpec("male", voice_index=1)
    assert m1.pick(GEMINI_VOICES) in GEMINI_VOICES["male"] and m1.pick(GEMINI_VOICES) != m2.pick(GEMINI_VOICES)


def test_emotion_maps_to_every_provider():
    sad = VoiceSpec("female", "sad")
    assert "sad" in sad.gemini_style().lower() and "female" in sad.parler_description().lower()
    assert sad.edge_prosody() == {"rate": "-15%", "pitch": "-8Hz", "volume": "-10%"}
    assert sad.eleven_text("hello") == "[sad] hello"
    assert VoiceSpec().edge_prosody() == {"rate": "+0%", "pitch": "+0Hz", "volume": "+0%"}


# ------------------------------------------------------------------ provider routing
@pytest.fixture
def chain(monkeypatch):
    breaker.reset()
    s = get_settings()
    monkeypatch.setattr(s, "tts_providers", "gemini,parler,openai,elevenlabs,edge")
    monkeypatch.setattr(s, "emotion_routing", True)
    monkeypatch.setattr(s, "gemini_api_key", "k")
    monkeypatch.setattr(s, "tts_openai_api_key", "")
    monkeypatch.setattr(s, "elevenlabs_api_key", "")
    monkeypatch.setattr(speech.local_voice, "parler_available", lambda: False)
    calls: list[str] = []

    def fake(name, fail=False):
        async def run(text, lang, v):
            calls.append(name)
            if fail:
                raise RuntimeError("429 RESOURCE_EXHAUSTED quota exceeded")
            return name.encode()
        return run

    monkeypatch.setitem(speech.PROVIDERS, "gemini", fake("gemini"))
    monkeypatch.setitem(speech.PROVIDERS, "edge", fake("edge"))
    yield calls, fake
    breaker.reset()


async def test_neutral_lines_use_free_voice_first(chain):
    calls, _ = chain
    res = await speech.synthesize("hello", "English", VoiceSpec("male", "neutral"))
    assert res.provider == "edge" and not res.degraded and calls == ["edge"]


async def test_emotional_lines_prefer_emotional_provider(chain):
    calls, _ = chain
    res = await speech.synthesize("hello", "English", VoiceSpec("male", "angry"))
    assert res.provider == "gemini" and not res.degraded


async def test_unconfigured_providers_are_skipped():
    s = get_settings()
    assert speech.configured("openai") is bool(s.tts_openai_api_key and s.tts_openai_base_url)
    assert speech.configured("edge")


async def test_quota_error_opens_breaker_and_marks_degraded(chain, monkeypatch):
    calls, fake = chain
    monkeypatch.setitem(speech.PROVIDERS, "gemini", fake("gemini", fail=True))
    first = await speech.synthesize("hi", "English", VoiceSpec("female", "sad"))
    assert first.provider == "edge" and first.degraded
    calls.clear()
    await speech.synthesize("hi again", "English", VoiceSpec("female", "sad"))
    assert calls == ["edge"]  # gemini skipped while its breaker is open — no wasted call


async def test_upgrade_only_tries_emotional_providers(chain, monkeypatch):
    calls, fake = chain
    monkeypatch.setitem(speech.PROVIDERS, "gemini", fake("gemini", fail=True))
    with pytest.raises(gemini.AIUserError):
        await speech.synthesize("hi", "English", VoiceSpec("female", "sad"), emotional_only=True)
    assert "edge" not in calls


# ------------------------------------------------------------------ downloader
@pytest.mark.parametrize(
    "message,kind",
    [
        ("ERROR: [youtube] abc: Sign in to confirm you’re not a bot", downloader.DownloadBlocked),
        ("ERROR: Private video. Sign in if you've been granted access", downloader.DownloadRefused),
        ("ERROR: This video is DRM protected", downloader.DownloadRefused),
        ("ERROR: Join this channel to get access to members-only content", downloader.DownloadRefused),
        ("ERROR: Unsupported URL: https://example.com/page", downloader.DownloadRefused),
    ],
)
def test_download_errors_become_clear_messages(message, kind):
    err = downloader._friendly(Exception(message))
    assert isinstance(err, kind) and "ERROR" not in str(err)


@pytest.mark.parametrize(
    "info,needle",
    [
        ({"_type": "playlist", "entries": [{}]}, "Playlists"),
        ({"is_live": True}, "Live"),
        ({"availability": "needs_auth"}, "login"),
        ({"has_drm": True}, "DRM"),
        ({"duration": 3 * 3600}, "limit"),
    ],
)
def test_refused_before_downloading(info, needle):
    with pytest.raises(downloader.DownloadRefused, match=needle):
        downloader._check(info, 60)


def test_youtube_detection():
    assert downloader.is_youtube("https://youtu.be/abc") and downloader.is_youtube("https://m.youtube.com/watch?v=1")
    assert not downloader.is_youtube("https://notyoutube.com/x")


async def test_url_job_falls_back_to_gemini_for_blocked_youtube(auth_client, monkeypatch):
    async def blocked(url, dest):
        raise downloader.DownloadBlocked("bot check")

    seen = {}

    async def watch(url, translate_to, progress):
        seen["url"] = url
        return gemini._GResult(detected_language="Hindi", confidence_score=0.9, speaker_count=1,
                               speakers=[gemini._GSpeaker(label="Speaker 1", gender="female")],
                               segments=[gemini._GSegment(speaker="Speaker 1", start_seconds=0, end_seconds=1,
                                                          type="speech", emotion="happy", native="नमस्ते", roman="namaste")])

    monkeypatch.setattr(downloader, "download", blocked)
    monkeypatch.setattr(gemini, "transcribe_youtube", watch)
    monkeypatch.setattr(downloader, "_assert_public_host", lambda u: None, raising=False)
    from app.routers import transcriptions as tr

    monkeypatch.setattr(tr, "_assert_public_host", lambda u: None)
    r = await auth_client.post("/api/transcriptions/from-url", json={"url": "https://www.youtube.com/watch?v=x"})
    assert r.status_code == 201 and r.json()["source_url"].startswith("https://www.youtube.com")
    for _ in range(50):
        job = (await auth_client.get(f"/api/transcriptions/{r.json()['id']}")).json()
        if job["status"] in ("done", "failed"):
            break
        await asyncio.sleep(0.05)
    assert job["status"] == "done", job.get("error")
    assert seen["url"] == "https://www.youtube.com/watch?v=x"
    assert job["speakers"][0]["gender"] == "female" and job["has_media"] is False


# ------------------------------------------------------------------ cloning consent
async def test_cloning_requires_install_and_consent(auth_client, monkeypatch):
    async def fake_transcribe(path, mime, translate_to, progress):
        return gemini._GResult(detected_language="English", confidence_score=1, speaker_count=1,
                               speakers=[gemini._GSpeaker(label="Speaker 1", gender="male")],
                               segments=[gemini._GSegment(speaker="Speaker 1", start_seconds=0, end_seconds=1,
                                                          type="speech", emotion="neutral", native="hi", roman="hi")])

    monkeypatch.setattr(gemini, "transcribe_file", fake_transcribe)
    r = await auth_client.post("/api/transcriptions", files={"file": ("a.wav", b"RIFF", "audio/wav")})
    jid = r.json()["id"]
    for _ in range(50):
        if (await auth_client.get(f"/api/transcriptions/{jid}")).json()["status"] == "done":
            break
        await asyncio.sleep(0.05)

    from app.services import local_voice

    monkeypatch.setattr(local_voice, "cloning_available", lambda: False)
    r = await auth_client.get(f"/api/transcriptions/{jid}/dub", params={"kind": "native", "voice_mode": "clone"})
    assert r.status_code == 400 and "isn't installed" in r.json()["detail"]

    monkeypatch.setattr(local_voice, "cloning_available", lambda: True)
    r = await auth_client.get(f"/api/transcriptions/{jid}/dub", params={"kind": "native", "voice_mode": "clone"})
    assert r.status_code == 403  # no consent yet

    assert (await auth_client.post(f"/api/transcriptions/{jid}/clone-consent", json={"confirm": False})).status_code == 400
    assert (await auth_client.post(f"/api/transcriptions/{jid}/clone-consent", json={"confirm": True})).status_code == 200
    assert (await auth_client.get(f"/api/transcriptions/{jid}")).json()["clone_consent"] is True
    assert (await auth_client.delete(f"/api/transcriptions/{jid}/clone-consent")).status_code == 204
    assert (await auth_client.get(f"/api/transcriptions/{jid}")).json()["clone_consent"] is False


async def test_dub_skips_events_and_lyrics(auth_client, monkeypatch):
    async def fake_transcribe(path, mime, translate_to, progress):
        return gemini._GResult(detected_language="English", confidence_score=1, speaker_count=1,
                               speakers=[gemini._GSpeaker(label="Speaker 1", gender="male")],
                               segments=[
                                   gemini._GSegment(speaker="Speaker 1", start_seconds=0, end_seconds=1, type="speech",
                                                    emotion="sad", native="spoken", roman="spoken"),
                                   gemini._GSegment(speaker="Speaker 1", start_seconds=1, end_seconds=2, type="event",
                                                    event="crying", emotion="sad", native="", roman=""),
                                   gemini._GSegment(speaker="Speaker 1", start_seconds=2, end_seconds=3, type="lyrics",
                                                    emotion="loving", native="sung words", roman="sung words"),
                               ])

    spoken = []

    async def fake_synth(text, language=None, voice=None, clone_reference=None, emotional_only=False):
        spoken.append((text, voice.gender, voice.emotion))
        return speech.SpeechResult(b"\x00\x00" * 240, "gemini")

    monkeypatch.setattr(gemini, "transcribe_file", fake_transcribe)
    monkeypatch.setattr(speech, "synthesize", fake_synth)
    r = await auth_client.post("/api/transcriptions", files={"file": ("b.wav", b"RIFF", "audio/wav")})
    jid = r.json()["id"]
    for _ in range(50):
        if (await auth_client.get(f"/api/transcriptions/{jid}")).json()["status"] == "done":
            break
        await asyncio.sleep(0.05)
    dub = await auth_client.get(f"/api/transcriptions/{jid}/dub", params={"kind": "native"})
    assert dub.status_code == 200
    assert spoken == [("spoken", "male", "sad")]  # crying + lyrics stayed silent; male voice, sad emotion
    one = await auth_client.get(f"/api/transcriptions/{jid}/segments/1/speech")
    assert one.status_code == 400  # an event line can't be voiced
