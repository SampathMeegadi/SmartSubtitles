"""Gemini: transcription/OCR + diarization + romanization + translation, and text-to-speech."""

import asyncio
import logging
import random
from collections.abc import Awaitable, Callable
from pathlib import Path

from google import genai
from google.genai import errors, types
from pydantic import BaseModel

from ..config import get_settings

log = logging.getLogger(__name__)

ProgressFn = Callable[[int, str], Awaitable[None]]

TTS_SAMPLE_RATE = 24_000  # Gemini TTS returns 16-bit mono PCM at 24 kHz


class AIUserError(Exception):
    """An error whose message is safe and useful to show to the end user."""


# Kept separate from schemas.Segment: the response schema sent to Gemini should be simple
# (no numeric constraints), and we validate/clean it ourselves afterwards.
class _GSegment(BaseModel):
    speaker: str
    start_seconds: float
    end_seconds: float
    native: str
    roman: str
    translation: str | None = None


class _GResult(BaseModel):
    detected_language: str
    confidence_score: float
    speaker_count: int
    segments: list[_GSegment]


SYSTEM_INSTRUCTION = """You are an expert multilingual transcriber, OCR engine, speaker-diarization system and phonetic romanizer.

<RULES>
- AUDIO/VIDEO: identify distinct speakers (diarization) and transcribe turn by turn. Label them "Speaker 1", "Speaker 2", ...
  Give accurate start_seconds and end_seconds for every segment. Keep segments short (one sentence, max ~7 seconds) so they work as subtitles.
- IMAGE/DOCUMENT: extract all visible text, preserving reading order. Use section labels like "Title", "Paragraph", "Page 1" as the speaker; set start_seconds and end_seconds to 0.
- Detect the language automatically. `native` is the exact text in its original script.
- `roman` is a phonetically accurate romanization using ONLY lowercase English letters a-z, spaces and basic punctuation.
  It must be readable aloud exactly as spoken. Never include any non-Latin characters in `roman`.
- Do NOT translate in `native` or `roman`; only transliterate sounds.
- Do not guess, summarize, or paraphrase. If nothing intelligible is present, return an empty segments list.
</RULES>

<ROMANIZATION_EXAMPLES>
Telugu "నువ్వు ఏం చేస్తున్నావ్" -> "nuvvu em chestunnav"
Hindi "तुम क्या कर रहे हो" -> "tum kya kar rahe ho"
Tamil "எப்படி இருக்கீங்க" -> "eppadi irukkeenga"
</ROMANIZATION_EXAMPLES>"""


def _client() -> genai.Client:
    key = get_settings().gemini_api_key
    if not key:
        raise AIUserError("Server is missing GEMINI_API_KEY. Add it to .env.local.")
    # v1beta: speech_config (TTS) and the newest models are only exposed there
    return genai.Client(api_key=key, http_options=types.HttpOptions(api_version="v1beta"))


class AIBusyError(AIUserError):
    """Model overloaded / rate-limited even after retries — worth trying another model."""


def _model_chain(primary: str, fallbacks: str) -> list[str]:
    chain = [primary] + [m.strip() for m in fallbacks.split(",") if m.strip()]
    return list(dict.fromkeys(chain))  # dedupe, keep order


def _classify(err: Exception) -> tuple[bool, str]:
    """-> (retriable, user-facing message)"""
    code = getattr(err, "code", None)
    msg = str(err)
    if code in (429, 500, 503, 504) or "UNAVAILABLE" in msg or "overloaded" in msg:
        return True, "The AI service is busy. Please try again in a minute."
    if code in (401, 403) or "API key" in msg:
        return False, "The server's Gemini API key was rejected."
    if code == 413:
        return False, "File is too large for the AI service."
    if "SAFETY" in msg or "blocked" in msg.lower():
        return False, "Content was blocked by safety filters."
    if code == 400:
        return False, f"The AI service rejected this file ({msg[:200]})."
    return isinstance(err, (asyncio.TimeoutError, ConnectionError)), f"AI processing failed: {msg[:300]}"


async def _with_retries(fn: Callable[[], Awaitable], attempts: int = 3):
    last: Exception | None = None
    for i in range(attempts):
        try:
            return await fn()
        except AIUserError:
            raise
        except (errors.APIError, asyncio.TimeoutError, ConnectionError) as e:
            last = e
            retriable, friendly = _classify(e)
            log.warning("Gemini attempt %d/%d failed: %s", i + 1, attempts, e)
            if not retriable or i == attempts - 1:
                raise (AIBusyError if retriable else AIUserError)(friendly) from e
            # exponential backoff with jitter: ~2s, 4s, 8s
            await asyncio.sleep(2 ** (i + 1) + random.random())
    raise AIUserError(_classify(last)[1] if last else "Unknown AI error")


async def _generate_with_fallback(
    client: genai.Client,
    models: list[str],
    contents,
    config: types.GenerateContentConfig,
    on_switch: Callable[[str], Awaitable[None]] | None = None,
):
    """Newest model first; if it stays overloaded after retries, degrade to older, stabler models."""
    for idx, model in enumerate(models):
        last = idx == len(models) - 1
        try:
            # an overloaded model can take ~60s to say 503, so don't linger when there's a fallback
            return await _with_retries(
                lambda m=model: client.aio.models.generate_content(model=m, contents=contents, config=config),
                attempts=3 if last else 2,
            )
        except AIBusyError:
            if idx == len(models) - 1:
                raise
            log.warning("Model %s busy, falling back to %s", model, models[idx + 1])
            if on_switch:
                await on_switch(models[idx + 1])


async def transcribe_file(
    path: Path, mime_type: str, translate_to: str | None, progress: ProgressFn
) -> _GResult:
    s = get_settings()
    client = _client()

    # File API (not inline base64): supports large audio/video and avoids huge request bodies.
    await progress(10, "Uploading to AI service…")
    uploaded = await _with_retries(
        lambda: client.aio.files.upload(file=str(path), config={"mime_type": mime_type})
    )
    try:
        for _ in range(120):  # video needs server-side processing before it can be used
            if uploaded.state and uploaded.state.name == "ACTIVE":
                break
            if uploaded.state and uploaded.state.name == "FAILED":
                raise AIUserError("The AI service could not process this media file.")
            await progress(20, "AI service is preparing the media…")
            await asyncio.sleep(2)
            uploaded = await client.aio.files.get(name=uploaded.name)

        prompt = "Transcribe/extract this file and return JSON matching the schema."
        if translate_to:
            prompt += f" Also fill `translation` for every segment with a natural {translate_to} translation."
        else:
            prompt += " Leave `translation` null."

        await progress(40, "Transcribing, identifying speakers and romanizing…")

        async def switched(model: str) -> None:
            await progress(45, f"Primary model is busy — continuing with {model}…")

        resp = await _generate_with_fallback(
            client,
            _model_chain(s.gemini_model, s.gemini_fallback_models),
            [uploaded, prompt],
            types.GenerateContentConfig(
                system_instruction=SYSTEM_INSTRUCTION,
                response_mime_type="application/json",
                response_schema=_GResult,
                temperature=0.2,
            ),
            switched,
        )
        result = resp.parsed if isinstance(resp.parsed, _GResult) else None
        if result is None:
            if not resp.text:
                raise AIUserError("The AI returned an empty response — no speech or text detected?")
            result = _GResult.model_validate_json(resp.text)
        return result
    finally:
        try:
            await client.aio.files.delete(name=uploaded.name)
        except Exception:  # cleanup is best-effort; files also expire after 48h
            pass


async def synthesize_speech(text: str, voice: str | None = None, style: str | None = None) -> bytes:
    """Return raw 16-bit mono PCM at TTS_SAMPLE_RATE."""
    s = get_settings()
    client = _client()
    prompt = f"{style.strip()}: {text}" if style else text
    resp = await _generate_with_fallback(
        client,
        _model_chain(s.gemini_tts_model, s.gemini_tts_fallback_models),
        prompt,
        types.GenerateContentConfig(
            response_modalities=["AUDIO"],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice or s.gemini_tts_voice)
                )
            ),
        ),
    )
    try:
        data = resp.candidates[0].content.parts[0].inline_data.data
    except (AttributeError, IndexError, TypeError):
        raise AIUserError("The text-to-speech service returned no audio.")
    if not data:
        raise AIUserError("The text-to-speech service returned no audio.")
    return data
