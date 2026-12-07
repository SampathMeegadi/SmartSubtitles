"""Optional GPU voice models (pip install -r requirements-voice.txt):

* Indic Parler-TTS (AI4Bharat, Apache-2.0) — emotional TTS for ~20 Indian languages, steered by a
  plain-text voice description. Gated on Hugging Face: accept the terms once and set HF_TOKEN.
* OpenVoice V2 tone-color converter (MyShell, MIT) — makes any TTS output sound like a reference
  speaker. Language-agnostic, so it works on Telugu/Tamil output from Gemini/Edge/Parler.

Everything is imported lazily so the default install never needs PyTorch.
"""

import asyncio
import logging
import tempfile
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import get_settings

log = logging.getLogger(__name__)
_gpu_lock = threading.Lock()  # one model call at a time on a 6 GB laptop GPU


def _device() -> str:
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"


def resample(samples: np.ndarray, src: int, dst: int) -> np.ndarray:
    if src == dst or len(samples) == 0:
        return samples.astype(np.float32)
    n = int(round(len(samples) * dst / src))
    return np.interp(np.linspace(0, len(samples) - 1, n), np.arange(len(samples)), samples).astype(np.float32)


def float_to_pcm16(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()


def pcm16_to_float(pcm: bytes) -> np.ndarray:
    return np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0


# ------------------------------------------------------------------ Indic Parler-TTS
@lru_cache
def parler_available() -> bool:
    try:
        import parler_tts  # noqa: F401
        import torch  # noqa: F401
    except ImportError:
        return False
    return bool(get_settings().hf_token) or _cached_on_disk("ai4bharat/indic-parler-tts")


def _cached_on_disk(repo: str) -> bool:
    try:
        from huggingface_hub import try_to_load_from_cache

        return isinstance(try_to_load_from_cache(repo, "config.json"), str)
    except Exception:
        return False


@lru_cache
def _parler():
    import torch
    from parler_tts import ParlerTTSForConditionalGeneration
    from transformers import AutoTokenizer

    repo, token = "ai4bharat/indic-parler-tts", get_settings().hf_token or None
    dev = _device()
    model = ParlerTTSForConditionalGeneration.from_pretrained(
        repo, token=token, torch_dtype=torch.float16 if dev == "cuda" else torch.float32
    ).to(dev)
    tok = AutoTokenizer.from_pretrained(repo, token=token)
    desc_tok = AutoTokenizer.from_pretrained(model.config.text_encoder._name_or_path, token=token)
    return model, tok, desc_tok, dev


def _parler_run(text: str, description: str, out_rate: int) -> bytes:
    import torch

    with _gpu_lock:
        model, tok, desc_tok, dev = _parler()
        d = desc_tok(description, return_tensors="pt").to(dev)
        p = tok(text, return_tensors="pt").to(dev)
        with torch.inference_mode():
            audio = model.generate(input_ids=d.input_ids, attention_mask=d.attention_mask,
                                   prompt_input_ids=p.input_ids, prompt_attention_mask=p.attention_mask)
        samples = audio.float().cpu().numpy().squeeze()
    return float_to_pcm16(resample(samples, model.config.sampling_rate, out_rate))


async def parler_synthesize(text: str, description: str, out_rate: int) -> bytes:
    return await asyncio.to_thread(_parler_run, text, description, out_rate)


# ------------------------------------------------------------------ OpenVoice V2 (cloning)
@lru_cache
def cloning_available() -> bool:
    if not get_settings().voice_cloning:
        return False
    try:
        import torch  # noqa: F401
        from openvoice.api import ToneColorConverter  # noqa: F401
    except ImportError:
        return False
    return True


@lru_cache
def _converter():
    from huggingface_hub import hf_hub_download
    from openvoice.api import ToneColorConverter

    cfg = hf_hub_download("myshell-ai/OpenVoiceV2", "converter/config.json")
    ckpt = hf_hub_download("myshell-ai/OpenVoiceV2", "converter/checkpoint.pth")
    # Watermark stays ON: every cloned clip carries an inaudible "AI-generated" mark (wavmark).
    # (OpenVoice can't turn it off anyway — its constructor forwards the flag to a base class that rejects it.)
    conv = ToneColorConverter(cfg, device=_device())
    conv.load_ckpt(ckpt)
    return conv


@lru_cache(maxsize=64)
def _target_se(reference_wav: str, mtime: float):
    """Voice print of the original speaker; cached next to the sample on disk too."""
    import torch

    se_path = Path(reference_wav).with_suffix(".se.pth")
    if se_path.exists() and se_path.stat().st_mtime >= mtime:
        return torch.load(se_path, map_location=_device())
    se = _converter().extract_se([reference_wav], se_save_path=str(se_path))
    return se


def _convert_run(pcm: bytes, rate: int, reference_wav: Path) -> bytes:
    from .media import write_wav

    with _gpu_lock:
        conv = _converter()
        sr = conv.hps.data.sampling_rate
        with tempfile.TemporaryDirectory() as tmp:
            src = write_wav(resample(pcm16_to_float(pcm), rate, sr), sr, Path(tmp) / "src.wav")
            out = Path(tmp) / "out.wav"
            src_se = conv.extract_se([str(src)])  # voice print of the base TTS voice
            tgt_se = _target_se(str(reference_wav), reference_wav.stat().st_mtime)
            conv.convert(audio_src_path=str(src), src_se=src_se, tgt_se=tgt_se, output_path=str(out), tau=0.3)
            import soundfile as sf

            samples, out_sr = sf.read(str(out), dtype="float32")
    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    return float_to_pcm16(resample(samples, out_sr, rate))


async def clone_voice(pcm: bytes, rate: int, reference_wav: Path) -> bytes:
    """Re-color `pcm` (any TTS voice) to sound like the speaker in `reference_wav`."""
    return await asyncio.to_thread(_convert_run, pcm, rate, reference_wav)


