"""The job that turns an uploaded file into a finished Transcription row.

Runs inside the ARQ worker (QUEUE_MODE=arq) or as an asyncio task in the API (QUEUE_MODE=inline).
Progress is written to the DB, which the SSE endpoint streams to the browser — so it works no
matter which process runs the job.
"""

import asyncio
import logging
import re
from pathlib import Path

from ..db import SessionLocal
from ..models import Transcription
from ..config import get_settings
from ..schemas import EMOTIONS, EVENTS
from . import downloader, gemini, gender, local_engine, media
from .media import decode_pcm, has_ffmpeg
from .transliteration import romanize

log = logging.getLogger(__name__)
_NON_ASCII = re.compile(r"[^\x00-\x7F]")


async def _update(job_id: str, **fields) -> None:
    async with SessionLocal() as session:
        row = await session.get(Transcription, job_id)
        if row:
            for k, v in fields.items():
                setattr(row, k, v)
            await session.commit()


_SPEECH_TYPES = ("speech", "lyrics", "event")


def clean_segments(raw: list[dict]) -> list[dict]:
    """Normalize model output: ordered ids, sane times, valid labels, guaranteed ASCII romanization.

    Event lines (laughter, music…) carry no words — `native` holds the tag shown in subtitles,
    and they are never spoken in the dub.
    """
    out = []
    for seg in raw:
        kind = seg.get("type") if seg.get("type") in _SPEECH_TYPES else "speech"
        native = (seg.get("native") or "").strip()
        event = (seg.get("event") or "").strip().lower() or None
        if kind == "event":
            event = event if event in EVENTS else (event and "other") or "other"
            native, roman = f"[{event}]", f"[{event}]"
        else:
            if not native:
                continue
            event = None
            roman = (seg.get("roman") or "").strip()
            # The model occasionally leaks native script into `roman`; fall back to rule-based romanization.
            if not roman or _NON_ASCII.search(roman):
                roman = romanize(native)
        start = max(0.0, float(seg.get("start", 0) or 0))
        end = max(start, float(seg.get("end", 0) or 0))
        emotion = seg.get("emotion") if seg.get("emotion") in EMOTIONS else "neutral"
        out.append(
            {
                "id": len(out),
                "speaker": (seg.get("speaker") or "Speaker 1").strip(),
                "start": round(start, 3),
                "end": round(end, 3),
                "native": native,
                "roman": roman,
                "translation": None if kind == "event" else (seg.get("translation") or None),
                "type": kind,
                "emotion": emotion,
                "event": event,
            }
        )
    return out


def clean_speakers(raw: list[dict], segments: list[dict]) -> list[dict]:
    """One entry per speaker label that actually appears, keeping the model's gender when given."""
    given = {(r.get("label") or "").strip(): r.get("gender") for r in raw}
    labels = list(dict.fromkeys(s["speaker"] for s in segments if s["type"] != "event"))
    return [{"label": lb, "gender": given.get(lb) if given.get(lb) in ("male", "female") else "unknown"}
            for lb in labels]


def _fill_genders_from_pitch(media: Path, segments: list[dict], speakers: list[dict]) -> list[dict]:
    """For speakers the AI marked "unknown", estimate gender from median voice pitch."""
    if not has_ffmpeg():
        return speakers
    for sp in speakers:
        if sp["gender"] != "unknown":
            continue
        lines = [s for s in segments if s["speaker"] == sp["label"] and s["type"] == "speech"][:12]
        try:
            audio = [decode_pcm(media, 16000, s["start"], s["end"]) for s in lines if s["end"] - s["start"] > 0.5]
        except Exception:
            continue
        if audio:
            import numpy as np

            sp["gender"] = gender.classify(gender.median_f0(np.concatenate(audio)))
    return speakers


async def process_transcription(job_id: str) -> None:
    s = get_settings()
    async with SessionLocal() as session:
        row = await session.get(Transcription, job_id)
        if not row or not (row.media_path or row.source_url):
            return
        media_path = Path(row.media_path) if row.media_path else None
        mime, translate_to, engine, url = row.mime_type, row.translate_to, row.engine, row.source_url

    async def progress(pct: int, msg: str) -> None:
        await _update(job_id, progress=pct, message=msg)

    await _update(job_id, status="processing", progress=5, message="Starting…", error=None)
    try:
        res = None
        # 1) URL jobs: download with yt-dlp; if a platform blocks us and it's YouTube, let Gemini watch it directly
        if media_path is None and url:
            await progress(5, "Downloading from the link…")
            try:
                dl = await downloader.download(url, s.storage_dir / "media" / job_id)
                media_path, mime = dl.path, dl.mime
                await _update(job_id, media_path=str(dl.path), mime_type=dl.mime, file_name=dl.title[:500])
            except downloader.DownloadBlocked:
                if not (downloader.is_youtube(url) and engine == "gemini"):
                    raise
                res = await gemini.transcribe_youtube(url, translate_to, progress)

        # 2) analyze
        if res is None and engine == "local":
            await progress(20, "Transcribing locally (Whisper + diarization)…")
            local = await local_engine.transcribe_local(media_path)
            segments = clean_segments(local["segments"])
            speakers = clean_speakers([], segments)
            meta = {k: local[k] for k in ("detected_language", "confidence", "speaker_count")}
        else:
            if res is None:
                send_path, send_mime = await media.ensure_gemini_compatible(media_path, mime)
                res = await gemini.transcribe_file(send_path, send_mime, translate_to, progress)
            segments = clean_segments(
                [
                    {"speaker": x.speaker, "start": x.start_seconds, "end": x.end_seconds, "native": x.native,
                     "roman": x.roman, "translation": x.translation, "type": x.type, "emotion": x.emotion,
                     "event": x.event}
                    for x in res.segments
                ]
            )
            speakers = clean_speakers([sp.model_dump() for sp in res.speakers], segments)
            meta = {
                "detected_language": res.detected_language,
                "confidence": max(0.0, min(1.0, res.confidence_score)),
                "speaker_count": len(speakers) or res.speaker_count,
            }
        if not segments:
            raise gemini.AIUserError("No speech, text or sounds were detected in this file.")

        # 3) gender fallback from pitch (also the only gender source for ENGINE=local)
        if media_path is not None and any(sp["gender"] == "unknown" for sp in speakers):
            await progress(95, "Analyzing voices…")
            speakers = await asyncio.to_thread(_fill_genders_from_pitch, media_path, segments, speakers)

        await _update(job_id, status="done", progress=100, message="Done", segments=segments,
                      speakers=speakers, **meta)
    except gemini.AIUserError as e:
        await _update(job_id, status="failed", message=None, error=str(e))
    except Exception as e:  # never leave a job stuck in "processing"
        log.exception("Job %s crashed", job_id)
        await _update(job_id, status="failed", message=None, error=f"Unexpected error: {e}")
