"""Text-to-speech provider chain with gender-matched voices, emotion and optional voice cloning.

Default order (TTS_PROVIDERS):  gemini → parler → openai → elevenlabs → edge
  gemini      Gemini TTS (model fallback chain inside)       emotion ✓  free tier
  parler      AI4Bharat Indic Parler-TTS on the local GPU    emotion ✓  free, optional install
  openai      any OpenAI-compatible /audio/speech endpoint   emotion ✓  paid, only with a key
              (OpenAI, OpenRouter, Groq …)
  elevenlabs  ElevenLabs v3 audio tags                       emotion ✓  free allowance, only with a key
  edge        Microsoft Edge voices, prosody approximation   emotion ~  free, no key

Routing rules
* Neutral lines go to Edge first — it sounds just as good there and saves emotional quota.
* Providers that are out of quota/overloaded are skipped for a cooldown (services/breaker.py).
* An emotional line that could only be voiced by Edge is marked `degraded`; it is re-generated
  with a real emotional voice later (routers/speech.py: upgrade).
* Cloning is a post-process: whatever voice answered is re-colored to the original speaker.

All providers return 16-bit mono PCM at SAMPLE_RATE, so one dub can mix them.
"""

import logging
from dataclasses import dataclass
from pathlib import Path

import httpx

from ..config import get_settings
from . import breaker, gemini, local_voice
from .transliteration import detect_script
from .voice_style import ELEVENLABS_VOICES, GEMINI_VOICES, OPENAI_VOICES, VoiceSpec

log = logging.getLogger(__name__)

SAMPLE_RATE = gemini.TTS_SAMPLE_RATE  # 24 kHz

# language -> (female voice, male voice)
EDGE_VOICES: dict[str, tuple[str, str]] = {
    "telugu": ("te-IN-ShrutiNeural", "te-IN-MohanNeural"),
    "hindi": ("hi-IN-SwaraNeural", "hi-IN-MadhurNeural"),
    "tamil": ("ta-IN-PallaviNeural", "ta-IN-ValluvarNeural"),
    "kannada": ("kn-IN-SapnaNeural", "kn-IN-GaganNeural"),
    "malayalam": ("ml-IN-SobhanaNeural", "ml-IN-MidhunNeural"),
    "bengali": ("bn-IN-TanishaaNeural", "bn-IN-BashkarNeural"),
    "marathi": ("mr-IN-AarohiNeural", "mr-IN-ManoharNeural"),
    "gujarati": ("gu-IN-DhwaniNeural", "gu-IN-NiranjanNeural"),
    "urdu": ("ur-IN-GulNeural", "ur-IN-SalmanNeural"),
    "english": ("en-US-AvaMultilingualNeural", "en-US-AndrewMultilingualNeural"),
    "spanish": ("es-ES-ElviraNeural", "es-ES-AlvaroNeural"),
    "french": ("fr-FR-DeniseNeural", "fr-FR-HenriNeural"),
    "german": ("de-DE-KatjaNeural", "de-DE-ConradNeural"),
    "japanese": ("ja-JP-NanamiNeural", "ja-JP-KeitaNeural"),
    "korean": ("ko-KR-SunHiNeural", "ko-KR-InJoonNeural"),
    "chinese": ("zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural"),
    "arabic": ("ar-SA-ZariyahNeural", "ar-SA-HamedNeural"),
}
_SCRIPT_TO_LANG = {"Hindi/Marathi/Sanskrit": "hindi", "Punjabi": "hindi", "Odia": "hindi"}
EMOTION_CAPABLE = ("gemini", "parler", "openai", "elevenlabs")


@dataclass
class SpeechResult:
    pcm: bytes
    provider: str
    degraded: bool = False  # emotional line that only got Edge's prosody approximation
    cloned: bool = False


def resolve_language(text: str, hint: str | None) -> str:
    """Pick a voice language: explicit hint (e.g. 'Telugu', 'te', 'English') → script detection → English."""
    if hint:
        h = hint.strip().lower()
        for lang in EDGE_VOICES:
            if h == lang or h.startswith(lang) or (len(h) >= 3 and lang.startswith(h)):
                return lang
    detected = detect_script(text)
    if detected:
        label = detected[1]
        return _SCRIPT_TO_LANG.get(label, label.lower())
    return "english"


def edge_voice(language: str, gender: str = "female") -> str:
    female, male = EDGE_VOICES.get(language, EDGE_VOICES["english"])
    return male if gender == "male" else female


def _decode_mp3(data: bytes) -> bytes:
    import miniaudio

    decoded = miniaudio.decode(data, output_format=miniaudio.SampleFormat.SIGNED16, nchannels=1,
                               sample_rate=SAMPLE_RATE)
    return decoded.samples.tobytes()


# ------------------------------------------------------------------ providers
async def _gemini(text: str, lang: str, v: VoiceSpec) -> bytes:
    return await gemini.synthesize_speech(text, v.pick(GEMINI_VOICES), v.gemini_style())


async def _parler(text: str, lang: str, v: VoiceSpec) -> bytes:
    return await local_voice.parler_synthesize(text, v.parler_description(), SAMPLE_RATE)


async def _openai(text: str, lang: str, v: VoiceSpec) -> bytes:
    s = get_settings()
    async with httpx.AsyncClient(timeout=60) as client:
        r = await client.post(
            f"{s.tts_openai_base_url.rstrip('/')}/audio/speech",
            headers={"Authorization": f"Bearer {s.tts_openai_api_key}"},
            json={"model": s.tts_openai_model, "input": text, "voice": v.pick(OPENAI_VOICES),
                  "instructions": v.openai_instructions(), "response_format": "mp3"},
        )
    if r.status_code != 200:
        raise RuntimeError(f"{r.status_code} {r.text[:200]}")
    return _decode_mp3(r.content)


async def _elevenlabs(text: str, lang: str, v: VoiceSpec) -> bytes:
    s = get_settings()
    voices = dict(ELEVENLABS_VOICES)
    if s.elevenlabs_voice_female:
        voices["female"] = [s.elevenlabs_voice_female]
    if s.elevenlabs_voice_male:
        voices["male"] = [s.elevenlabs_voice_male]
    async with httpx.AsyncClient(timeout=60) as client:
        r = await client.post(
            f"https://api.elevenlabs.io/v1/text-to-speech/{v.pick(voices)}?output_format=mp3_44100_128",
            headers={"xi-api-key": s.elevenlabs_api_key},
            json={"text": v.eleven_text(text), "model_id": s.elevenlabs_model},
        )
    if r.status_code != 200:
        raise RuntimeError(f"{r.status_code} {r.text[:200]}")
    return _decode_mp3(r.content)


async def _edge(text: str, lang: str, v: VoiceSpec) -> bytes:
    import edge_tts

    mp3 = bytearray()
    async for chunk in edge_tts.Communicate(text, edge_voice(lang, v.gender), **v.edge_prosody()).stream():
        if chunk["type"] == "audio":
            mp3.extend(chunk["data"])
    if not mp3:
        raise gemini.AIUserError("Edge TTS returned no audio.")
    return _decode_mp3(bytes(mp3))


PROVIDERS = {"gemini": _gemini, "parler": _parler, "openai": _openai, "elevenlabs": _elevenlabs, "edge": _edge}


def configured(name: str) -> bool:
    """Is this provider usable at all on this server (installed / has a key)?"""
    s = get_settings()
    return {
        "gemini": bool(s.gemini_api_key),
        "parler": local_voice.parler_available(),
        "openai": bool(s.tts_openai_api_key and s.tts_openai_base_url),
        "elevenlabs": bool(s.elevenlabs_api_key),
        "edge": True,
    }.get(name, False)


def provider_order(v: VoiceSpec, emotional_only: bool = False) -> list[str]:
    s = get_settings()
    order = [p.strip() for p in s.tts_providers.split(",") if p.strip() in PROVIDERS]
    if emotional_only:
        order = [p for p in order if p in EMOTION_CAPABLE]
    elif s.emotion_routing and not v.emotional and "edge" in order:
        order = ["edge"] + [p for p in order if p != "edge"]  # neutral: free voice first, save quota
    return [p for p in order if configured(p)]


async def synthesize(
    text: str,
    language: str | None = None,
    voice: VoiceSpec | None = None,
    clone_reference: Path | None = None,
    emotional_only: bool = False,
) -> SpeechResult:
    """Speak `text`. Tries providers in order; optionally re-colors the result to a cloned voice."""
    v = voice or VoiceSpec()
    lang = resolve_language(text, language)
    errors: list[str] = []
    for name in provider_order(v, emotional_only):
        if not breaker.available(name):
            errors.append(f"{name}: cooling down")
            continue
        try:
            pcm = await PROVIDERS[name](text, lang, v)
        except Exception as e:  # quota, overload, network: fall through to the next provider
            breaker.record_failure(name, e)
            log.warning("TTS provider %s failed: %s", name, e)
            errors.append(f"{name}: {e}")
            continue
        breaker.record_success(name)
        result = SpeechResult(pcm, name, degraded=(name == "edge" and v.emotional))
        if clone_reference is not None:
            try:
                result.pcm = await local_voice.clone_voice(pcm, SAMPLE_RATE, clone_reference)
                result.cloned = True
            except Exception as e:  # keep the gender-matched voice rather than failing the line
                log.warning("Voice cloning failed, keeping %s voice: %s", name, e)
        return result
    raise gemini.AIUserError("All speech providers failed. " + " | ".join(errors)[:400])
