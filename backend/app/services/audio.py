"""WAV helpers for text-to-speech output and time-aligned dubbing (audio-to-audio)."""

import io
import wave
from collections.abc import Sequence

SAMPLE_WIDTH = 2  # 16-bit


def pcm_to_wav(pcm: bytes, sample_rate: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(SAMPLE_WIDTH)
        w.setframerate(sample_rate)
        w.writeframes(pcm)
    return buf.getvalue()


def build_dub_track(clips: Sequence[tuple[float, bytes]], sample_rate: int) -> bytes:
    """Place each PCM clip at its start time (seconds) on one silent timeline.

    If a clip runs past the next one's start, the next clip is pushed later rather than
    overlapping — speech stays intelligible and the drift resets at the next gap.
    """
    bytes_per_sec = sample_rate * SAMPLE_WIDTH
    out = bytearray()
    for start, pcm in sorted(clips, key=lambda c: c[0]):
        target = int(start * bytes_per_sec)
        target -= target % SAMPLE_WIDTH  # keep sample alignment
        if target > len(out):
            out.extend(b"\x00" * (target - len(out)))
        out.extend(pcm)
    return pcm_to_wav(bytes(out), sample_rate)
