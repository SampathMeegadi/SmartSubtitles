"""Text-to-speech provider chain: Gemini TTS (best quality) → Edge TTS (free, no key).

Every provider returns the same thing — 16-bit mono PCM at SAMPLE_RATE — so the caller (cache,
per-line playback, time-aligned dub builder) never needs to know which one answered.
Order is configurable with TTS_PROVIDERS, e.g. "edge" alone for a fully free setup.
"""

import logging

from ..config import get_settings
from . import gemini
from .transliteration import detect_script

log = logging.getLogger(__name__)

SAMPLE_RATE = gemini.TTS_SAMPLE_RATE  # 24 kHz — Edge output is resampled to match

# language -> (female voice, male voice). Alternating by speaker gives a multi-voice dub.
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
# Script-based detection can't tell Hindi from Marathi (both Devanagari) — the hint wins when given.
_SCRIPT_TO_LANG = {"Hindi/Marathi/Sanskrit": "hindi", "Punjabi": "hindi", "Odia": "hindi"}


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


def edge_voice(language: str, variant: int = 0) -> str:
    female, male = EDGE_VOICES.get(language, EDGE_VOICES["english"])
    return female if variant % 2 == 0 else male


async def _edge(text: str, language: str, variant: int) -> bytes:
    import edge_tts
    import miniaudio

    voice = edge_voice(language, variant)
    mp3 = bytearray()
    async for chunk in edge_tts.Communicate(text, voice).stream():
        if chunk["type"] == "audio":
            mp3.extend(chunk["data"])
    if not mp3:
        raise gemini.AIUserError("Edge TTS returned no audio.")
    # MP3 -> 24 kHz mono s16 PCM, same format as Gemini, so dub tracks can mix providers
    decoded = miniaudio.decode(
        bytes(mp3), output_format=miniaudio.SampleFormat.SIGNED16, nchannels=1, sample_rate=SAMPLE_RATE
    )
    return decoded.samples.tobytes()


async def synthesize(
    text: str,
    language: str | None = None,
    variant: int = 0,
    gemini_voice: str | None = None,
    style: str | None = None,
) -> tuple[bytes, str]:
    """-> (pcm, provider name). Tries each configured provider until one succeeds."""
    providers = [p.strip() for p in get_settings().tts_providers.split(",") if p.strip()]
    lang = resolve_language(text, language)
    errors: list[str] = []
    for provider in providers:
        try:
            if provider == "gemini":
                return await gemini.synthesize_speech(text, gemini_voice, style), "gemini"
            if provider == "edge":
                return await _edge(text, lang, variant), "edge"
            log.warning("Unknown TTS provider %r ignored", provider)
        except Exception as e:  # quota, overload, network: fall through to the next provider
            log.warning("TTS provider %s failed: %s", provider, e)
            errors.append(f"{provider}: {e}")
    raise gemini.AIUserError("All speech providers failed. " + " | ".join(errors)[:400])
