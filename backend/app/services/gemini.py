"""Gemini: transcription/OCR + diarization + romanization + translation, and text-to-speech."""

import asyncio
import logging
import random
import re
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Literal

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
_Emotion = Literal["neutral", "happy", "sad", "angry", "excited", "fearful", "surprised", "calm", "loving", "disgusted"]


class _GSegment(BaseModel):
    speaker: str
    start_seconds: float
    end_seconds: float
    type: Literal["speech", "lyrics", "event"]
    event: str | None = None
    emotion: _Emotion
    native: str
    roman: str
    translation: str | None = None


class _GSpeaker(BaseModel):
    label: str
    gender: Literal["male", "female", "unknown"]


class _GResult(BaseModel):
    detected_language: str
    confidence_score: float
    speaker_count: int
    speakers: list[_GSpeaker]
    segments: list[_GSegment]


SYSTEM_INSTRUCTION = """You are an expert multilingual transcriber, OCR engine, speaker-diarization system, emotion analyst and phonetic romanizer.

<RULES>
- AUDIO/VIDEO: identify distinct speakers (diarization) and transcribe turn by turn. Label them "Speaker 1", "Speaker 2", ...
  Give accurate start_seconds and end_seconds for every segment. Keep segments short (one sentence, max ~7 seconds) so they work as subtitles.
  Only create a new speaker label when the VOICE is clearly different; one person changing tone is still the same speaker.
- `speakers`: one entry per speaker label with the perceived voice `gender` (male / female; "unknown" for children or when unsure).
- Segment `type`:
  * "speech"  = spoken words.
  * "lyrics"  = words that are SUNG. Transcribe the lyrics in `native`/`roman` as usual.
  * "event"   = a notable non-speech sound with no words: music without singing, laughter, crying, applause, cheering, sighs,
                screaming, long silence, background noise. Set `event` to ONE lowercase word from:
                music, laughter, crying, applause, cheering, silence, noise, sigh, cough, screaming, breathing, footsteps, door, phone, other.
                For events, `native` and `roman` must be an empty string "" — never invent words for non-speech sounds.
  Do not create events for brief background sounds under speech; give that speech line a matching emotion instead.
- `emotion` for every segment, judged from the VOICE (tone, pitch, pace), not just the words:
  neutral, happy, sad, angry, excited, fearful, surprised, calm, loving, disgusted. Events: the emotion the sound conveys (laughter -> happy, crying -> sad).
- IMAGE/DOCUMENT: extract all visible text, preserving reading order. Use section labels like "Title", "Paragraph", "Page 1" as the speaker;
  type "speech", emotion "neutral", start_seconds and end_seconds 0, speakers [].
- Detect the language automatically. `native` is the exact text in its original script.
- `roman` is a phonetically accurate romanization using ONLY lowercase English letters a-z, spaces and basic punctuation.
  It must be readable aloud exactly as spoken. Never include any non-Latin characters in `roman`.
- Do NOT translate in `native` or `roman`; only transliterate sounds.
- Do not guess, summarize, or paraphrase. If nothing is present, return an empty segments list.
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


class AIQuotaError(AIBusyError):
    """Daily/monthly quota used up: retrying the same model is pointless until it resets."""


QUOTA_MESSAGE = "The free daily AI quota is used up. It resets daily; other voices are used meanwhile."


def _is_quota(err: Exception) -> bool:
    msg = str(err)
    return getattr(err, "code", None) == 429 and bool(
        re.search(r"PerDay|PerMonth|daily|billing details|limit: 0", msg, re.IGNORECASE)
    )


def _classify(err: Exception) -> tuple[bool, str]:
    """-> (retriable, user-facing message)"""
    code = getattr(err, "code", None)
    msg = str(err)
    if _is_quota(err):
        return True, QUOTA_MESSAGE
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


def _network_errors() -> tuple[type[BaseException], ...]:
    """DNS failures, resets, TLS drops — from whichever HTTP stack the SDK uses (aiohttp or httpx)."""
    found: list[type[BaseException]] = [OSError, asyncio.TimeoutError]
    try:
        import aiohttp

        found.append(aiohttp.ClientError)
    except ImportError:
        pass
    try:
        import httpx

        found.append(httpx.TransportError)
    except ImportError:
        pass
    return tuple(found)


_NETWORK_ERRORS = _network_errors()
NETWORK_MESSAGE = "Couldn't reach the AI service (network problem). Check the internet connection and retry."


async def _with_retries(fn: Callable[[], Awaitable], attempts: int = 3):
    last: Exception | None = None
    for i in range(attempts):
        try:
            return await fn()
        except AIUserError:
            raise
        except errors.APIError as e:
            last = e
            if _is_quota(e):  # no retries: it won't succeed again until the quota resets
                log.warning("Gemini daily quota exhausted: %s", str(e)[:160])
                raise AIQuotaError(QUOTA_MESSAGE) from e
            retriable, friendly = _classify(e)
            log.warning("Gemini attempt %d/%d failed: %s", i + 1, attempts, e)
            if not retriable or i == attempts - 1:
                raise (AIBusyError if retriable else AIUserError)(friendly) from e
        except _NETWORK_ERRORS as e:
            # retry, but don't hop to a fallback model: a different model won't fix our network
            last = e
            log.warning("Network error talking to Gemini (attempt %d/%d): %s", i + 1, attempts, e)
            if i == attempts - 1:
                raise AIUserError(NETWORK_MESSAGE) from e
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


async def _analyze(client: genai.Client, media, translate_to: str | None, progress: ProgressFn) -> _GResult:
    s = get_settings()
    prompt = "Transcribe/extract this media and return JSON matching the schema."
    if translate_to:
        prompt += (f" Also fill `translation` for every speech/lyrics segment with a natural {translate_to} translation"
                   " (leave it null for events).")
    else:
        prompt += " Leave `translation` null."

    await progress(40, "Transcribing, identifying speakers, emotions and sounds…")

    async def switched(model: str) -> None:
        await progress(45, f"Primary model is busy — continuing with {model}…")

    resp = await _generate_with_fallback(
        client,
        _model_chain(s.gemini_model, s.gemini_fallback_models),
        [media, prompt],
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


async def transcribe_file(
    path: Path, mime_type: str, translate_to: str | None, progress: ProgressFn
) -> _GResult:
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
        return await _analyze(client, uploaded, translate_to, progress)
    finally:
        try:
            await client.aio.files.delete(name=uploaded.name)
        except Exception:  # cleanup is best-effort; files also expire after 48h
            pass


async def transcribe_youtube(url: str, translate_to: str | None, progress: ProgressFn) -> _GResult:
    """Gemini can watch PUBLIC YouTube videos by URL — no download, so no bot checks on our side."""
    await progress(15, "Sending the YouTube link straight to the AI service…")
    media = types.Part(file_data=types.FileData(file_uri=url, mime_type="video/*"))
    return await _analyze(_client(), media, translate_to, progress)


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
