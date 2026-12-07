from app.services import subtitles
from app.services.audio import build_dub_track
from app.services.pipeline import clean_segments
from app.services.transliteration import detect_script, romanize

SEGS = [
    {"id": 0, "speaker": "Speaker 1", "start": 0.0, "end": 2.5, "native": "తెలుగు", "roman": "telugu", "translation": "Telugu"},
    {"id": 1, "speaker": "Speaker 2", "start": 3661.25, "end": 3661.25, "native": "హలో", "roman": "halo", "translation": None},
]


def test_srt_format_and_timestamps():
    srt = subtitles.to_srt(SEGS, "roman")
    assert "1\n00:00:00,000 --> 00:00:02,500\ntelugu" in srt
    # zero-length cue gets a minimum duration; hours roll over correctly
    assert "2\n01:01:01,250 --> 01:01:03,250\nhalo" in srt


def test_vtt_has_header_and_voice_tags():
    vtt = subtitles.to_vtt(SEGS, "dual")
    assert vtt.startswith("WEBVTT")
    assert "00:00:00.000 --> 00:00:02.500\n<v Speaker 1>తెలుగు\ntelugu" in vtt


def test_translation_kind_falls_back():
    assert "halo" in subtitles.to_srt(SEGS, "translation")  # no translation -> roman


def test_detect_script():
    assert detect_script("నమస్కారం")[1] == "Telugu"
    assert detect_script("नमस्ते")[1].startswith("Hindi")
    assert detect_script("hello") is None


def test_romanize_is_ascii_and_reasonable():
    for text in ["नुव्वु", "तुम क्या कर रहे हो", "எப்படி இருக்கீங்க", "నువ్వు ఏం చేస్తున్నావ్"]:
        out = romanize(text)
        assert out and out.isascii(), out
    assert romanize("तुम क्या कर रहे हो") == "tum kya kar rahe ho"  # inherent-a dropped, written vowels kept


def test_clean_segments_fixes_leaked_script_and_bad_times():
    out = clean_segments(
        [
            {"speaker": "", "start": -1, "end": -5, "native": "हो", "roman": "हो"},
            {"speaker": "S", "start": 1, "end": 2, "native": "  ", "roman": "x"},  # empty -> dropped
        ]
    )
    assert len(out) == 1
    assert out[0]["roman"].isascii() and out[0]["roman"]
    assert out[0]["start"] == 0 and out[0]["end"] == 0
    assert out[0]["speaker"] == "Speaker 1"


def test_dub_track_places_clips_on_timeline():
    rate = 1000  # 2 bytes/sample -> 2000 bytes/sec
    wav = build_dub_track([(1.0, b"\x01\x00" * 10), (0.0, b"\x02\x00" * 10)], rate)
    pcm = wav[44:]  # strip WAV header
    assert pcm[:2] == b"\x02\x00"  # clip at t=0 first
    assert pcm[2000:2002] == b"\x01\x00"  # clip at t=1s starts at byte 2000
