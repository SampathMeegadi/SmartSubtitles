"""The job that turns an uploaded file into a finished Transcription row.

Runs inside the ARQ worker (QUEUE_MODE=arq) or as an asyncio task in the API (QUEUE_MODE=inline).
Progress is written to the DB, which the SSE endpoint streams to the browser — so it works no
matter which process runs the job.
"""

import logging
import re
from pathlib import Path

from ..db import SessionLocal
from ..models import Transcription
from . import gemini, local_engine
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


def clean_segments(raw: list[dict]) -> list[dict]:
    """Normalize model output: ordered ids, sane times, guaranteed ASCII romanization."""
    out = []
    for i, seg in enumerate(raw):
        native = (seg.get("native") or "").strip()
        if not native:
            continue
        start = max(0.0, float(seg.get("start", 0) or 0))
        end = max(start, float(seg.get("end", 0) or 0))
        roman = (seg.get("roman") or "").strip()
        # The model occasionally leaks native script into `roman`; fall back to rule-based romanization.
        if not roman or _NON_ASCII.search(roman):
            roman = romanize(native)
        out.append(
            {
                "id": len(out),
                "speaker": (seg.get("speaker") or "Speaker 1").strip(),
                "start": round(start, 3),
                "end": round(end, 3),
                "native": native,
                "roman": roman,
                "translation": (seg.get("translation") or None),
            }
        )
    return out


async def process_transcription(job_id: str) -> None:
    async with SessionLocal() as session:
        row = await session.get(Transcription, job_id)
        if not row or not row.media_path:
            return
        path, mime, translate_to, engine = Path(row.media_path), row.mime_type, row.translate_to, row.engine

    async def progress(pct: int, msg: str) -> None:
        await _update(job_id, progress=pct, message=msg)

    await _update(job_id, status="processing", progress=5, message="Starting…", error=None)
    try:
        if engine == "local":
            await progress(20, "Transcribing locally (Whisper + diarization)…")
            res = await local_engine.transcribe_local(path)
            segments = clean_segments(res["segments"])
            meta = {k: res[k] for k in ("detected_language", "confidence", "speaker_count")}
        else:
            res = await gemini.transcribe_file(path, mime, translate_to, progress)
            segments = clean_segments(
                [
                    {
                        "speaker": s.speaker,
                        "start": s.start_seconds,
                        "end": s.end_seconds,
                        "native": s.native,
                        "roman": s.roman,
                        "translation": s.translation,
                    }
                    for s in res.segments
                ]
            )
            meta = {
                "detected_language": res.detected_language,
                "confidence": max(0.0, min(1.0, res.confidence_score)),
                "speaker_count": res.speaker_count,
            }
        if not segments:
            raise gemini.AIUserError("No speech or text was detected in this file.")

        await _update(job_id, status="done", progress=100, message="Done", segments=segments, **meta)
    except gemini.AIUserError as e:
        await _update(job_id, status="failed", message=None, error=str(e))
    except Exception as e:  # never leave a job stuck in "processing"
        log.exception("Job %s crashed", job_id)
        await _update(job_id, status="failed", message=None, error=f"Unexpected error: {e}")
