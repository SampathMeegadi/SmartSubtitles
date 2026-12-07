"""Pure functions that turn segments into subtitle / text formats."""

from collections.abc import Sequence
from typing import Any

Kind = str  # "native" | "roman" | "translation" | "dual"


def _get(seg: Any, key: str, default=None):
    return seg.get(key, default) if isinstance(seg, dict) else getattr(seg, key, default)


def _ts(seconds: float, sep: str) -> str:
    ms_total = max(0, round(seconds * 1000))
    h, rem = divmod(ms_total, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02}:{m:02}:{s:02}{sep}{ms:03}"


def _text(seg: Any, kind: Kind) -> str:
    if _get(seg, "type") == "event":  # [laughter], [music] — same tag in every subtitle language
        return (_get(seg, "native") or f"[{_get(seg, 'event') or 'sound'}]").strip()
    body = _plain_text(seg, kind)
    return f"♪ {body} ♪" if _get(seg, "type") == "lyrics" and body else body


def _plain_text(seg: Any, kind: Kind) -> str:
    native = (_get(seg, "native") or "").strip()
    roman = (_get(seg, "roman") or "").strip()
    translation = (_get(seg, "translation") or "").strip()
    if kind == "roman":
        return roman or native
    if kind == "translation":
        return translation or roman or native
    if kind == "dual":  # native on top, romanized below — handy for learners
        return "\n".join(x for x in (native, roman) if x)
    return native


def _end(seg: Any) -> float:
    start, end = float(_get(seg, "start", 0)), float(_get(seg, "end", 0))
    return end if end > start else start + 2.0  # never emit a zero-length cue


def to_srt(segments: Sequence[Any], kind: Kind = "native") -> str:
    blocks = []
    for i, seg in enumerate(segments, 1):
        blocks.append(
            f"{i}\n{_ts(float(_get(seg, 'start', 0)), ',')} --> {_ts(_end(seg), ',')}\n{_text(seg, kind)}\n"
        )
    return "\n".join(blocks)


def to_vtt(segments: Sequence[Any], kind: Kind = "native") -> str:
    lines = ["WEBVTT", ""]
    for seg in segments:
        speaker = _get(seg, "speaker") or ""
        text = _text(seg, kind)
        # <v Speaker> voice tags let players style per-speaker
        body = f"<v {speaker}>{text}" if speaker else text
        lines += [f"{_ts(float(_get(seg, 'start', 0)), '.')} --> {_ts(_end(seg), '.')}", body, ""]
    return "\n".join(lines)


def to_txt(segments: Sequence[Any]) -> str:
    out = []
    for seg in segments:
        out.append(f"[{_ts(float(_get(seg, 'start', 0)), '.')[:8]}] {_get(seg, 'speaker', '')}")
        out.append(f"  {_get(seg, 'native', '')}")
        if _get(seg, "roman"):
            out.append(f"  {_get(seg, 'roman')}")
        if _get(seg, "translation"):
            out.append(f"  → {_get(seg, 'translation')}")
        out.append("")
    return "\n".join(out)
