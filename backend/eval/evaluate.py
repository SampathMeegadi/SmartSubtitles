"""Accuracy benchmark: WER/CER for transcription and CER for romanization.

Usage (from backend/):
    python -m eval.evaluate                       # runs eval/manifest.csv through Gemini
    python -m eval.evaluate --engine rule         # romanization only: rule-based vs reference roman
    python -m eval.evaluate --out eval/report.md

manifest.csv columns:  audio,language,reference_native,reference_roman
  audio            path relative to eval/ (wav/mp3/…)
  reference_native exact transcript in native script
  reference_roman  expected casual romanization

Why CER as well as WER: Indic languages are agglutinative (one long word = a whole phrase), so
a single wrong suffix makes WER look terrible; CER reflects how close the text actually is.
"""

import argparse
import asyncio
import csv
import mimetypes
import statistics
import sys
import time
import unicodedata
from pathlib import Path

import jiwer

from app.services import gemini
from app.services.pipeline import clean_segments
from app.services.transliteration import romanize

EVAL_DIR = Path(__file__).parent


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFC", text).lower()
    text = "".join(ch for ch in text if not unicodedata.category(ch).startswith("P"))  # drop punctuation
    return " ".join(text.split())


def score(ref: str, hyp: str) -> tuple[float, float]:
    r, h = _norm(ref), _norm(hyp)
    if not r:
        return 0.0, 0.0
    return jiwer.wer(r, h), jiwer.cer(r, h)


async def _noop(_p: int, _m: str) -> None:
    pass


async def run_gemini(path: Path) -> tuple[str, str, float]:
    t0 = time.perf_counter()
    mime = mimetypes.guess_type(path.name)[0] or "audio/wav"
    res = await gemini.transcribe_file(path, mime, None, _noop)
    segs = clean_segments([
        {"speaker": s.speaker, "start": s.start_seconds, "end": s.end_seconds, "native": s.native, "roman": s.roman}
        for s in res.segments
    ])
    return " ".join(s["native"] for s in segs), " ".join(s["roman"] for s in segs), time.perf_counter() - t0


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", default=str(EVAL_DIR / "manifest.csv"))
    ap.add_argument("--engine", choices=["gemini", "rule"], default="gemini")
    ap.add_argument("--out", default=None, help="write a markdown report here")
    args = ap.parse_args()

    rows = list(csv.DictReader(open(args.manifest, encoding="utf-8")))
    results = []
    for row in rows:
        if args.engine == "rule":
            native, latency = row["reference_native"], 0.0
            roman = romanize(native)
        else:
            path = EVAL_DIR / row["audio"]
            if not path.exists():
                print(f"skip (missing audio): {path}", file=sys.stderr)
                continue
            native, roman, latency = await run_gemini(path)
        wer, cer = score(row["reference_native"], native)
        _, rcer = score(row["reference_roman"], roman)
        results.append({**row, "wer": wer, "cer": cer, "roman_cer": rcer, "latency": latency, "hyp_roman": roman})
        print(f"{row['language']:<10} WER {wer:6.1%}  CER {cer:6.1%}  roman-CER {rcer:6.1%}  {latency:5.1f}s  {row['audio']}")

    if not results:
        print("No samples evaluated.")
        return 1

    by_lang: dict[str, list[dict]] = {}
    for r in results:
        by_lang.setdefault(r["language"], []).append(r)

    lines = [
        f"# SmartSubtitles accuracy report ({args.engine})",
        "",
        f"Model: `{gemini.get_settings().gemini_model}` · samples: {len(results)}",
        "",
        "| Language | n | WER | CER | Romanization CER | Avg latency |",
        "|---|---|---|---|---|---|",
    ]
    for lang, rs in sorted(by_lang.items()):
        m = lambda k: statistics.mean(x[k] for x in rs)  # noqa: E731
        lines.append(f"| {lang} | {len(rs)} | {m('wer'):.1%} | {m('cer'):.1%} | {m('roman_cer'):.1%} | {m('latency'):.1f}s |")
    m_all = lambda k: statistics.mean(x[k] for x in results)  # noqa: E731
    lines.append(f"| **All** | {len(results)} | {m_all('wer'):.1%} | {m_all('cer'):.1%} | {m_all('roman_cer'):.1%} | {m_all('latency'):.1f}s |")
    report = "\n".join(lines)
    print("\n" + report)
    if args.out:
        Path(args.out).write_text(report + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
