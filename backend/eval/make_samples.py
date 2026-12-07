"""Bootstrap eval audio by synthesizing each manifest line with Gemini TTS.

Synthetic speech is clean, so these numbers are an upper bound. For credible resume numbers,
replace eval/samples/*.wav with real recordings (your own voice, friends, Common Voice / IndicVoices clips).

    python -m eval.make_samples
"""

import asyncio
import csv
from pathlib import Path

from app.services import gemini
from app.services.audio import pcm_to_wav

EVAL_DIR = Path(__file__).parent


async def main() -> None:
    for row in csv.DictReader(open(EVAL_DIR / "manifest.csv", encoding="utf-8")):
        out = EVAL_DIR / row["audio"]
        if out.exists():
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        pcm = await gemini.synthesize_speech(row["reference_native"], style="Say naturally, at a normal pace")
        out.write_bytes(pcm_to_wav(pcm, gemini.TTS_SAMPLE_RATE))
        print("wrote", out)


if __name__ == "__main__":
    asyncio.run(main())
