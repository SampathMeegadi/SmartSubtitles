import asyncio
import ipaddress
import json
import mimetypes
import shutil
import socket
import uuid
from pathlib import Path
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from ..auth import get_current_user
from ..config import get_settings
from ..db import SessionLocal, get_session
from ..models import Transcription, User
from ..ratelimit import limiter
from ..schemas import (
    ExportFormat,
    FromUrlIn,
    OfflineImportIn,
    SegmentsPatch,
    TranscriptionOut,
    TranscriptionSummary,
)
from ..services import subtitles
from ..services.pipeline import clean_segments
from ..workers.queue import enqueue_transcription

router = APIRouter(prefix="/api/transcriptions", tags=["transcriptions"])

ALLOWED_PREFIXES = ("audio/", "video/", "image/")
ALLOWED_EXACT = {"application/pdf"}


def _allowed(mime: str) -> bool:
    return mime.startswith(ALLOWED_PREFIXES) or mime in ALLOWED_EXACT


def _to_out(row: Transcription) -> TranscriptionOut:
    out = TranscriptionOut.model_validate(row, from_attributes=True)
    out.has_media = bool(row.media_path and Path(row.media_path).exists())
    return out


async def _owned(session: AsyncSession, user: User, job_id: str) -> Transcription:
    row = await session.get(Transcription, job_id)
    if not row or row.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Transcription not found")
    return row


async def _create_job(
    session: AsyncSession, user: User, file_name: str, mime: str, path: Path, source: str, translate_to: str | None
) -> Transcription:
    s = get_settings()
    row = Transcription(
        user_id=user.id,
        file_name=file_name[:500],
        mime_type=mime,
        media_path=str(path),
        source=source,
        engine=s.engine,
        translate_to=(translate_to or None),
        status="queued",
        message="Waiting in queue…",
    )
    session.add(row)
    await session.commit()
    await enqueue_transcription(row.id)
    return row


# ---------------------------------------------------------------- create
@router.post("", response_model=TranscriptionOut, status_code=201)
@limiter.limit(lambda: get_settings().rate_limit_upload)
async def upload(
    request: Request,
    file: UploadFile = File(...),
    translate_to: str | None = Form(default=None),
    source: str = Form(default="upload"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    s = get_settings()
    mime = file.content_type or mimetypes.guess_type(file.filename or "")[0] or "application/octet-stream"
    if not _allowed(mime):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, f"Unsupported file type: {mime}")

    dest = s.storage_dir / "media" / f"{uuid.uuid4()}{Path(file.filename or '').suffix[:10]}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    limit, written = s.max_upload_mb * 1024 * 1024, 0
    with dest.open("wb") as fh:  # stream to disk; never hold the whole file in memory
        while chunk := await file.read(1024 * 1024):
            written += len(chunk)
            if written > limit:
                fh.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Max upload is {s.max_upload_mb} MB")
            fh.write(chunk)

    src = source if source in ("upload", "record") else "upload"
    row = await _create_job(session, user, file.filename or "upload", mime, dest, src, translate_to)
    return _to_out(row)


def _assert_public_host(url: str) -> None:
    """SSRF guard: refuse URLs that resolve to private / loopback / link-local addresses."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(400, "Only http(s) URLs are supported")
    try:
        infos = socket.getaddrinfo(parsed.hostname, None)
    except socket.gaierror:
        raise HTTPException(400, "Could not resolve that host")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise HTTPException(400, "That URL points to a private network address")


@router.post("/from-url", response_model=TranscriptionOut, status_code=201)
@limiter.limit(lambda: get_settings().rate_limit_upload)
async def from_url(
    request: Request,
    body: FromUrlIn,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Server-side download — fixes the browser CORS problem of the old client-only app."""
    s = get_settings()
    await asyncio.to_thread(_assert_public_host, body.url)
    dest = s.storage_dir / "media" / str(uuid.uuid4())
    dest.parent.mkdir(parents=True, exist_ok=True)
    limit = s.max_upload_mb * 1024 * 1024
    try:
        async with httpx.AsyncClient(follow_redirects=False, timeout=60) as client:
            async with client.stream("GET", body.url) as resp:
                if resp.status_code != 200:
                    raise HTTPException(400, f"Remote server answered HTTP {resp.status_code}")
                mime = resp.headers.get("content-type", "").split(";")[0].strip()
                if not _allowed(mime):
                    raise HTTPException(
                        415,
                        f"URL is not a direct media file ({mime or 'unknown type'}). "
                        "Streaming pages like YouTube are not supported — download the audio first.",
                    )
                written = 0
                with dest.open("wb") as fh:
                    async for chunk in resp.aiter_bytes(1024 * 1024):
                        written += len(chunk)
                        if written > limit:
                            raise HTTPException(413, f"Remote file exceeds {s.max_upload_mb} MB")
                        fh.write(chunk)
    except HTTPException:
        dest.unlink(missing_ok=True)
        raise
    except httpx.HTTPError as e:
        dest.unlink(missing_ok=True)
        raise HTTPException(400, f"Could not download: {e}") from e

    name = Path(urlparse(body.url).path).name or "remote-media"
    ext = mimetypes.guess_extension(mime) or ""
    final = dest.with_suffix(ext)
    shutil.move(dest, final)
    row = await _create_job(session, user, name, mime, final, "url", body.translate_to)
    return _to_out(row)


@router.post("/import", response_model=TranscriptionOut, status_code=201)
async def import_offline(
    body: OfflineImportIn,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Store a result produced in the browser while offline (Whisper in a Web Worker)."""
    segments = clean_segments([seg.model_dump() for seg in body.segments])
    row = Transcription(
        user_id=user.id,
        file_name=body.file_name[:500],
        source="offline",
        engine="browser-whisper",
        status="done",
        progress=100,
        message="Imported from offline mode",
        detected_language=body.detected_language,
        speaker_count=len({s["speaker"] for s in segments}) or 1,
        segments=segments,
    )
    session.add(row)
    await session.commit()
    return _to_out(row)


# ---------------------------------------------------------------- read
@router.get("", response_model=list[TranscriptionSummary])
async def list_transcriptions(
    limit: int = Query(50, le=200),
    offset: int = 0,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    rows = await session.scalars(
        select(Transcription)
        .where(Transcription.user_id == user.id)
        .order_by(desc(Transcription.created_at))
        .limit(limit)
        .offset(offset)
    )
    return list(rows)


@router.get("/{job_id}", response_model=TranscriptionOut)
async def get_transcription(
    job_id: str, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    return _to_out(await _owned(session, user, job_id))


@router.get("/{job_id}/events")
async def events(job_id: str, request: Request, user: User = Depends(get_current_user)):
    """Server-Sent Events: pushes {status, progress, message} until the job finishes."""
    async with SessionLocal() as session:
        await _owned(session, user, job_id)

    async def stream():
        last = None
        while not await request.is_disconnected():
            async with SessionLocal() as session:
                row = await session.get(Transcription, job_id)
            if row is None:
                break
            snap = {"status": row.status, "progress": row.progress, "message": row.message, "error": row.error}
            if snap != last:
                yield {"event": "progress", "data": json.dumps(snap)}
                last = snap
            if row.status in ("done", "failed"):
                yield {"event": "end", "data": json.dumps(snap)}
                break
            await asyncio.sleep(1)

    return EventSourceResponse(stream())


@router.get("/{job_id}/media")
async def media(job_id: str, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)):
    row = await _owned(session, user, job_id)
    if not row.media_path or not Path(row.media_path).exists():
        raise HTTPException(404, "No media stored for this transcription")
    # FileResponse supports Range requests, so the <video> player can seek.
    return FileResponse(row.media_path, media_type=row.mime_type, filename=row.file_name)


@router.get("/{job_id}/export")
async def export(
    job_id: str,
    format: ExportFormat = "srt",
    kind: str = Query("native", pattern="^(native|roman|translation|dual)$"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    row = await _owned(session, user, job_id)
    stem = Path(row.file_name).stem or "transcript"
    if format == "json":
        body, media_type = _to_out(row).model_dump_json(indent=2), "application/json"
    elif format == "txt":
        body, media_type = subtitles.to_txt(row.segments), "text/plain"
    elif format == "vtt":
        body, media_type = subtitles.to_vtt(row.segments, kind), "text/vtt"
    else:
        body, media_type = subtitles.to_srt(row.segments, kind), "application/x-subrip"
    suffix = "" if format in ("json", "txt") else f".{kind}"
    return PlainTextResponse(
        body,
        media_type=f"{media_type}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{stem}{suffix}.{format}"'},
    )


# ---------------------------------------------------------------- update / delete
@router.patch("/{job_id}/segments", response_model=TranscriptionOut)
async def update_segments(
    job_id: str,
    body: SegmentsPatch,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Save edits from the subtitle editor."""
    row = await _owned(session, user, job_id)
    row.segments = [seg.model_dump() for seg in sorted(body.segments, key=lambda x: x.start)]
    row.speaker_count = len({s["speaker"] for s in row.segments}) or row.speaker_count
    await session.commit()
    return _to_out(row)


@router.post("/{job_id}/retry", response_model=TranscriptionOut)
async def retry(job_id: str, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)):
    row = await _owned(session, user, job_id)
    if row.status != "failed" or not row.media_path:
        raise HTTPException(400, "Only failed jobs with stored media can be retried")
    row.status, row.progress, row.error, row.message = "queued", 0, None, "Waiting in queue…"
    await session.commit()
    await enqueue_transcription(row.id)
    return _to_out(row)


@router.delete("/{job_id}", status_code=204)
async def delete(job_id: str, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)):
    row = await _owned(session, user, job_id)
    if row.media_path:
        Path(row.media_path).unlink(missing_ok=True)
    shutil.rmtree(get_settings().storage_dir / "tts" / row.id, ignore_errors=True)
    await session.delete(row)
    await session.commit()
