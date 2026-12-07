"""ffmpeg helpers: locate the binary, normalize formats, decode audio, cut speaker samples."""

import asyncio
import glob
import os
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import get_settings
from .gemini import AIUserError

# Gemini accepts these directly; anything else (notably browser-recorded audio/webm) is converted.
GEMINI_AUDIO = {"audio/wav", "audio/x-wav", "audio/mp3", "audio/mpeg", "audio/aiff", "audio/aac",
                "audio/ogg", "audio/flac", "audio/mp4", "audio/m4a", "audio/x-m4a"}


@lru_cache
def ffmpeg_path() -> str | None:
    configured = get_settings().ffmpeg_path
    if configured and Path(configured).exists():
        return configured
    found = shutil.which("ffmpeg")
    if found:
        return found
    # winget installs land here and only reach PATH in *new* terminals
    local = os.environ.get("LOCALAPPDATA", "")
    hits = glob.glob(os.path.join(local, "Microsoft", "WinGet", "Packages", "*FFmpeg*", "*", "bin", "ffmpeg.exe"))
    return hits[0] if hits else None


def has_ffmpeg() -> bool:
    return ffmpeg_path() is not None


def _run(args: list[str]) -> bytes:
    exe = ffmpeg_path()
    if not exe:
        raise AIUserError("ffmpeg is not installed on the server (winget install Gyan.FFmpeg).")
    proc = subprocess.run([exe, "-hide_banner", "-loglevel", "error", *args], capture_output=True)
    if proc.returncode != 0:
        raise AIUserError(f"Could not process the media file: {proc.stderr.decode(errors='ignore')[:200]}")
    return proc.stdout


async def ensure_gemini_compatible(path: Path, mime: str) -> tuple[Path, str]:
    """Convert audio Gemini can't read (e.g. audio/webm from MediaRecorder) to MP3."""
    if not mime.startswith("audio/") or mime in GEMINI_AUDIO or not has_ffmpeg():
        return path, mime
    out = path.with_suffix(".mp3")
    await asyncio.to_thread(_run, ["-y", "-i", str(path), "-vn", "-ac", "1", "-b:a", "128k", str(out)])
    return out, "audio/mpeg"


def decode_pcm(path: Path, sample_rate: int = 16000, start: float | None = None, end: float | None = None) -> np.ndarray:
    """Any audio/video -> mono float32 samples. Uses ffmpeg (handles mp4/webm/m4a…)."""
    args = []
    if start is not None:
        args += ["-ss", f"{start:.3f}"]
    if end is not None:
        args += ["-to", f"{end:.3f}"]
    raw = _run([*args, "-i", str(path), "-vn", "-ac", "1", "-ar", str(sample_rate), "-f", "f32le", "-"])
    return np.frombuffer(raw, dtype=np.float32)


def write_wav(samples: np.ndarray, sample_rate: int, out: Path) -> Path:
    from .audio import pcm_to_wav

    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(pcm_to_wav(pcm, sample_rate))
    return out


def speaker_sample(media: Path, segments: list[dict], speaker: str, out: Path,
                   max_seconds: float = 20.0, sample_rate: int = 22050) -> Path | None:
    """Concatenate a speaker's clean *speech* lines (no music/laughter) into a reference clip for cloning."""
    chunks, total = [], 0.0
    for seg in sorted(segments, key=lambda s: s["end"] - s["start"], reverse=True):  # longest lines first
        if seg.get("speaker") != speaker or seg.get("type", "speech") != "speech":
            continue
        dur = seg["end"] - seg["start"]
        if dur < 0.8:
            continue
        chunks.append(decode_pcm(media, sample_rate, seg["start"], seg["end"]))
        total += dur
        if total >= max_seconds:
            break
    if total < 4.0:  # too little clean speech for a usable voice print
        return None
    return write_wav(np.concatenate(chunks), sample_rate, out)
