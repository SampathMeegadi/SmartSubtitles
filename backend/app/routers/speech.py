"""Audio-to-audio: text-to-speech per segment, and a full time-aligned dub track.

Speech comes from the provider chain in services/speech.py (Gemini → free Edge TTS), so a busy
or rate-limited provider degrades to the next one instead of failing the request.
"""

import asyncio
import hashlib
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..config import get_settings
from ..db import get_session
from ..models import Transcription, User
from ..ratelimit import limiter
from ..schemas import RomanizeIn, TTSIn
from ..services import gemini, speech
from ..services.audio import build_dub_track, pcm_to_wav
from ..services.transliteration import romanize

router = APIRouter(prefix="/api", tags=["speech"])

MAX_DUB_SEGMENTS = 300


def _wav(data: bytes, filename: str | None = None, providers: set[str] | None = None) -> Response:
    headers = {"Cache-Control": "private, max-age=86400"}
    if filename:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    if providers:
        headers["X-TTS-Provider"] = ",".join(sorted(providers))
        headers["Access-Control-Expose-Headers"] = "X-TTS-Provider"
    return Response(data, media_type="audio/wav", headers=headers)


async def _cached_pcm(job_id: str, text: str, language: str | None, variant: int) -> tuple[bytes, str]:
    """TTS is the expensive part, so cache PCM on disk keyed by content + voice choice.

    The provider that made a clip is stored next to it, so cached responses still report it.
    """
    key = hashlib.sha256(f"{language}|{variant}|{text}".encode()).hexdigest()[:24]
    path: Path = get_settings().storage_dir / "tts" / job_id / f"{key}.pcm"
    meta = path.with_suffix(".provider")
    if path.exists():
        return path.read_bytes(), (meta.read_text() if meta.exists() else "cache")
    try:
        pcm, provider = await speech.synthesize(text, language, variant)
    except gemini.AIUserError as e:
        raise HTTPException(502, str(e))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(pcm)
    meta.write_text(provider)
    return pcm, provider


def _segment_text(seg: dict, kind: str) -> str:
    if kind == "translation":
        if not seg.get("translation"):
            raise HTTPException(400, "This transcription has no translation. Re-run with a target language.")
        return seg["translation"]
    return seg["native"]  # speaking the native script gives the true pronunciation of the romanized line


def _voice_context(row: Transcription, kind: str) -> tuple[str | None, dict[str, int]]:
    """Language hint for the voice, and a voice variant per speaker (Speaker 1 female, Speaker 2 male, …)."""
    language = row.translate_to if kind == "translation" else row.detected_language
    speakers: dict[str, int] = {}
    for s in row.segments:
        speakers.setdefault(s["speaker"], len(speakers))
    return language, speakers


async def _owned(session: AsyncSession, user: User, job_id: str) -> Transcription:
    row = await session.get(Transcription, job_id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Transcription not found")
    return row


@router.post("/tts")
@limiter.limit(lambda: get_settings().rate_limit_tts)
async def tts(request: Request, body: TTSIn, user: User = Depends(get_current_user)):
    try:
        pcm, provider = await speech.synthesize(body.text, None, 0, body.voice, body.style)
    except gemini.AIUserError as e:
        raise HTTPException(502, str(e))
    return _wav(pcm_to_wav(pcm, speech.SAMPLE_RATE), providers={provider})


@router.get("/transcriptions/{job_id}/segments/{seg_id}/speech")
@limiter.limit(lambda: get_settings().rate_limit_tts)
async def segment_speech(
    request: Request,
    job_id: str,
    seg_id: int,
    kind: str = Query("native", pattern="^(native|translation)$"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    row = await _owned(session, user, job_id)
    seg = next((s for s in row.segments if s["id"] == seg_id), None)
    if seg is None:
        raise HTTPException(404, "Segment not found")
    language, speakers = _voice_context(row, kind)
    pcm, provider = await _cached_pcm(job_id, _segment_text(seg, kind), language, speakers.get(seg["speaker"], 0))
    return _wav(pcm_to_wav(pcm, speech.SAMPLE_RATE), providers={provider})


@router.get("/transcriptions/{job_id}/dub")
@limiter.limit("10/hour")
async def dub(
    request: Request,
    job_id: str,
    kind: str = Query("translation", pattern="^(native|translation)$"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Speech -> text -> speech: one WAV where every segment is spoken at its original timestamp."""
    row = await _owned(session, user, job_id)
    segs = row.segments[:MAX_DUB_SEGMENTS]
    if not segs:
        raise HTTPException(400, "Nothing to dub")
    texts = [_segment_text(s, kind) for s in segs]  # validate before spending any TTS calls
    language, speakers = _voice_context(row, kind)

    sem = asyncio.Semaphore(4)  # be polite to provider rate limits

    async def one(seg: dict, text: str) -> tuple[float, bytes, str]:
        async with sem:
            pcm, provider = await _cached_pcm(job_id, text, language, speakers.get(seg["speaker"], 0))
            return float(seg["start"]), pcm, provider

    results = await asyncio.gather(*(one(s, t) for s, t in zip(segs, texts)))
    stem = Path(row.file_name).stem or "dub"
    track = build_dub_track([(start, pcm) for start, pcm, _ in results], speech.SAMPLE_RATE)
    return _wav(track, f"{stem}.{kind}.dub.wav", providers={p for *_, p in results})


@router.post("/romanize")
async def romanize_text(body: RomanizeIn, user: User = Depends(get_current_user)):
    return {"roman": romanize(body.text)}
