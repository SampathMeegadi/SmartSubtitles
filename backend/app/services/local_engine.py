"""Optional fully-local engine: faster-whisper (ASR) + pyannote (speaker diarization).

Requires `pip install -r requirements-local.txt` and HF_TOKEN (pyannote models are gated on
Hugging Face). Heavy imports happen lazily so the default Gemini setup never needs PyTorch.
"""

import asyncio
from functools import lru_cache
from pathlib import Path

from ..config import get_settings
from .gemini import AIUserError


@lru_cache
def _whisper():
    try:
        from faster_whisper import WhisperModel
    except ImportError as e:
        raise AIUserError("ENGINE=local needs: pip install -r requirements-local.txt") from e
    return WhisperModel("large-v3-turbo", device="auto", compute_type="int8")


@lru_cache
def _diarizer():
    try:
        from pyannote.audio import Pipeline
    except ImportError:
        return None
    token = get_settings().hf_token
    if not token:
        return None
    return Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", use_auth_token=token)


def _speaker_at(turns: list[tuple[float, float, str]], start: float, end: float) -> str:
    """Pick the diarization speaker with the most overlap with [start, end]."""
    best, best_overlap = "Speaker 1", 0.0
    for t0, t1, label in turns:
        overlap = min(end, t1) - max(start, t0)
        if overlap > best_overlap:
            best, best_overlap = label, overlap
    return best


def _run(path: Path) -> dict:
    segments_iter, info = _whisper().transcribe(str(path), vad_filter=True)
    segs = [(s.start, s.end, s.text.strip()) for s in segments_iter if s.text.strip()]

    turns: list[tuple[float, float, str]] = []
    diarizer = _diarizer()
    if diarizer is not None:
        names: dict[str, str] = {}
        for turn, _, raw in diarizer(str(path)).itertracks(yield_label=True):
            names.setdefault(raw, f"Speaker {len(names) + 1}")
            turns.append((turn.start, turn.end, names[raw]))

    out = [
        {"speaker": _speaker_at(turns, a, b), "start": a, "end": b, "native": text}
        for a, b, text in segs
    ]
    return {
        "detected_language": info.language,
        "confidence": round(float(info.language_probability), 3),
        "speaker_count": len({s["speaker"] for s in out}) or 1,
        "segments": out,
    }


async def transcribe_local(path: Path) -> dict:
    # CPU-bound: keep it off the event loop
    return await asyncio.to_thread(_run, path)
