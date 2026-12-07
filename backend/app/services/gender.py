"""Pitch-based voice gender estimate — a fallback when the AI says "unknown" or for ENGINE=local.

Adult speaking pitch (F0): men ~85-155 Hz, women ~165-255 Hz. We take the median F0 of the
voiced frames for a speaker and classify with a gap in between left as "unknown"
(children, falsetto, very deep female voices are ambiguous — better to say so than guess).
"""

import numpy as np

MALE_MAX_HZ = 150.0
FEMALE_MIN_HZ = 170.0


def frame_f0(frame: np.ndarray, sr: int, fmin: float = 60.0, fmax: float = 400.0) -> float | None:
    """Autocorrelation pitch for one frame; None if unvoiced/silent."""
    frame = frame - frame.mean()
    if np.sqrt(np.mean(frame**2)) < 0.01:  # silence
        return None
    corr = np.correlate(frame, frame, mode="full")[len(frame) - 1:]
    lo, hi = int(sr / fmax), min(int(sr / fmin), len(corr) - 1)
    if hi <= lo:
        return None
    lag = lo + int(np.argmax(corr[lo:hi]))
    if corr[lag] < 0.3 * corr[0]:  # weak periodicity -> unvoiced (noise, fricatives)
        return None
    return sr / lag


def median_f0(samples: np.ndarray, sr: int = 16000) -> float | None:
    size, hop = int(0.04 * sr), int(0.02 * sr)
    f0s = [f for i in range(0, len(samples) - size, hop) if (f := frame_f0(samples[i:i + size], sr))]
    return float(np.median(f0s)) if len(f0s) >= 10 else None


def classify(f0: float | None) -> str:
    if f0 is None:
        return "unknown"
    if f0 <= MALE_MAX_HZ:
        return "male"
    if f0 >= FEMALE_MIN_HZ:
        return "female"
    return "unknown"
