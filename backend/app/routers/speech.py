"""Audio-to-audio: per-line speech, full time-aligned dubs, voice cloning consent, quality upgrades.

* Voices match each speaker's detected gender (Speaker 1 male -> male voice), and two speakers of
  the same gender get different voices.
* Each line is spoken with its detected emotion.
* Event lines ([laughter], [music]) and sung lyrics stay silent in the dub — the timeline simply
  leaves a gap where they were.
* voice_mode=clone re-colors every line to the original speaker (needs consent + OpenVoice).
"""

import asyncio
import hashlib
import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import get_current_user
from ..config import get_settings
from ..db import SessionLocal, get_session
from ..models import Transcription, User
from ..ratelimit import limiter
from ..schemas import CloneConsentIn, RomanizeIn, TTSIn
from ..services import gemini, local_voice, media, speech
from ..services.audio import build_dub_track, pcm_to_wav
from ..services.transliteration import romanize
from ..services.voice_style import VoiceSpec

router = APIRouter(prefix="/api", tags=["speech"])

MAX_DUB_SEGMENTS = 300
VoiceMode = Query("gender", pattern="^(gender|clone)$")


def _wav(data: bytes, filename: str | None = None, providers: set[str] | None = None, **extra: str) -> Response:
    headers = {"Cache-Control": "private, max-age=86400"}
    if filename:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    expose = []
    if providers:
        headers["X-TTS-Provider"] = ",".join(sorted(providers))
        expose.append("X-TTS-Provider")
    for k, v in extra.items():
        name = "X-" + k.replace("_", "-").title()
        headers[name] = v
        expose.append(name)
    if expose:
        headers["Access-Control-Expose-Headers"] = ", ".join(expose)
    return Response(data, media_type="audio/wav", headers=headers)


def _tts_dir(job_id: str) -> Path:
    return get_settings().storage_dir / "tts" / job_id


def _voice_dir(job_id: str) -> Path:
    return get_settings().storage_dir / "voices" / job_id


# ------------------------------------------------------------------ voice context
class _Ctx:
    """Everything needed to voice any line of one transcription consistently."""

    def __init__(self, row: Transcription, kind: str, mode: str):
        self.row, self.kind, self.mode = row, kind, mode
        self.language = row.translate_to if kind == "translation" else row.detected_language
        genders = {sp["label"]: sp.get("gender", "unknown") for sp in (row.speakers or [])}
        # n-th speaker of each gender -> different prebuilt voice
        self.voices: dict[str, VoiceSpec] = {}
        counters: dict[str, int] = {}
        for label in dict.fromkeys(s["speaker"] for s in row.segments):
            g = genders.get(label, "unknown")
            key = g if g in ("male", "female") else "female"
            self.voices[label] = VoiceSpec(gender=g, voice_index=counters.get(key, 0))
            counters[key] = counters.get(key, 0) + 1

    def spec(self, seg: dict) -> VoiceSpec:
        base = self.voices.get(seg["speaker"], VoiceSpec())
        return VoiceSpec(gender=base.gender, emotion=seg.get("emotion", "neutral"), voice_index=base.voice_index)

    async def clone_reference(self, speaker: str) -> Path | None:
        if self.mode != "clone":
            return None
        sample = _voice_dir(self.row.id) / f"{re.sub(r'[^A-Za-z0-9_-]', '_', speaker)}.wav"
        if not sample.exists():
            made = await asyncio.to_thread(media.speaker_sample, Path(self.row.media_path), self.row.segments,
                                           speaker, sample)
            if made is None:
                return None  # not enough clean speech: this speaker falls back to the gender-matched voice
        return sample


def _check_clone_allowed(row: Transcription) -> None:
    if not local_voice.cloning_available():
        raise HTTPException(400, "Voice cloning isn't installed on this server (see requirements-voice.txt).")
    if not row.clone_consent_at:
        raise HTTPException(403, "Confirm you have the right to use these voices before cloning them.")
    if not row.media_path or not Path(row.media_path).exists():
        raise HTTPException(400, "The original media is needed to clone voices.")


def _speakable(seg: dict) -> bool:
    return seg.get("type", "speech") == "speech" and bool((seg.get("native") or "").strip())


def _segment_text(seg: dict, kind: str) -> str:
    if not _speakable(seg):
        raise HTTPException(400, "Sound events and sung lyrics are not re-voiced.")
    if kind == "translation":
        if not seg.get("translation"):
            raise HTTPException(400, "This transcription has no translation. Re-run with a target language.")
        return seg["translation"]
    return seg["native"]  # speaking the native script gives the true pronunciation of the romanized line


async def _cached_line(ctx: _Ctx, seg: dict, text: str) -> tuple[bytes, dict]:
    """TTS is the expensive part: cache PCM on disk, with a JSON sidecar describing how it was made."""
    v = ctx.spec(seg)
    key = hashlib.sha256(
        f"{ctx.language}|{v.gender}|{v.voice_index}|{v.emotion}|{ctx.mode}|{seg['speaker']}|{text}".encode()
    ).hexdigest()[:24]
    path = _tts_dir(ctx.row.id) / f"{key}.pcm"
    meta_path = path.with_suffix(".json")
    if path.exists() and meta_path.exists():
        return path.read_bytes(), json.loads(meta_path.read_text())
    ref = await ctx.clone_reference(seg["speaker"])
    try:
        res = await speech.synthesize(text, ctx.language, v, clone_reference=ref)
    except gemini.AIUserError as e:
        raise HTTPException(502, str(e))
    if ref is not None and not res.cloned:
        # cloning failed this time (GPU busy, model error…): serve the gender-matched voice but don't
        # cache it under the "clone" key, so the next request tries cloning again
        return res.pcm, {"provider": res.provider, "degraded": res.degraded, "cloned": False}
    meta = {"provider": res.provider, "degraded": res.degraded, "cloned": res.cloned, "text": text,
            "language": ctx.language, "gender": v.gender, "emotion": v.emotion, "voice_index": v.voice_index,
            "speaker": seg["speaker"], "mode": ctx.mode}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(res.pcm)
    meta_path.write_text(json.dumps(meta))
    return res.pcm, meta


async def _owned(session: AsyncSession, user: User, job_id: str) -> Transcription:
    row = await session.get(Transcription, job_id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Transcription not found")
    return row


# ------------------------------------------------------------------ endpoints
@router.post("/tts")
@limiter.limit(lambda: get_settings().rate_limit_tts)
async def tts(request: Request, body: TTSIn, user: User = Depends(get_current_user)):
    try:
        res = await speech.synthesize(body.text, None, VoiceSpec())
    except gemini.AIUserError as e:
        raise HTTPException(502, str(e))
    return _wav(pcm_to_wav(res.pcm, speech.SAMPLE_RATE), providers={res.provider})


@router.get("/transcriptions/{job_id}/segments/{seg_id}/speech")
@limiter.limit(lambda: get_settings().rate_limit_tts)
async def segment_speech(
    request: Request,
    job_id: str,
    seg_id: int,
    kind: str = Query("native", pattern="^(native|translation)$"),
    voice_mode: str = VoiceMode,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    row = await _owned(session, user, job_id)
    if voice_mode == "clone":
        _check_clone_allowed(row)
    seg = next((s for s in row.segments if s["id"] == seg_id), None)
    if seg is None:
        raise HTTPException(404, "Segment not found")
    pcm, meta = await _cached_line(_Ctx(row, kind, voice_mode), seg, _segment_text(seg, kind))
    return _wav(pcm_to_wav(pcm, speech.SAMPLE_RATE), providers={meta["provider"]},
                degraded=str(meta["degraded"]).lower(), cloned=str(meta["cloned"]).lower())


@router.get("/transcriptions/{job_id}/dub")
@limiter.limit("10/hour")
async def dub(
    request: Request,
    job_id: str,
    kind: str = Query("translation", pattern="^(native|translation)$"),
    voice_mode: str = VoiceMode,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Speech -> text -> speech: one WAV where every spoken line is placed at its original timestamp."""
    row = await _owned(session, user, job_id)
    if voice_mode == "clone":
        _check_clone_allowed(row)
    segs = [s for s in row.segments if _speakable(s)][:MAX_DUB_SEGMENTS]
    if not segs:
        raise HTTPException(400, "Nothing to dub — no spoken lines (only music/sounds?).")
    texts = [_segment_text(s, kind) for s in segs]  # validate before spending any TTS calls
    ctx = _Ctx(row, kind, voice_mode)

    sem = asyncio.Semaphore(2 if voice_mode == "clone" else 4)  # GPU / provider rate limits

    async def one(seg: dict, text: str):
        async with sem:
            pcm, meta = await _cached_line(ctx, seg, text)
            return float(seg["start"]), pcm, meta

    results = await asyncio.gather(*(one(s, t) for s, t in zip(segs, texts)))
    stem = Path(row.file_name).stem or "dub"
    track = build_dub_track([(start, pcm) for start, pcm, _ in results], speech.SAMPLE_RATE)
    degraded = sum(1 for *_, m in results if m["degraded"])
    return _wav(track, f"{stem}.{kind}.{voice_mode}.dub.wav", providers={m["provider"] for *_, m in results},
                degraded_lines=str(degraded), cloned_lines=str(sum(1 for *_, m in results if m["cloned"])))


@router.post("/transcriptions/{job_id}/clone-consent")
async def clone_consent(
    job_id: str, body: CloneConsentIn, user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if not body.confirm:
        raise HTTPException(400, "Consent must be explicitly confirmed.")
    row = await _owned(session, user, job_id)
    row.clone_consent_at = datetime.now(timezone.utc)
    await session.commit()
    return {"clone_consent": True, "at": row.clone_consent_at.isoformat()}


@router.delete("/transcriptions/{job_id}/clone-consent", status_code=204)
async def revoke_clone_consent(
    job_id: str, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    """Revoking also deletes the extracted voice samples and every cloned clip."""
    row = await _owned(session, user, job_id)
    row.clone_consent_at = None
    await session.commit()
    shutil.rmtree(_voice_dir(job_id), ignore_errors=True)
    for meta_path in _tts_dir(job_id).glob("*.json"):
        if json.loads(meta_path.read_text()).get("mode") == "clone":
            meta_path.with_suffix(".pcm").unlink(missing_ok=True)
            meta_path.unlink(missing_ok=True)


async def upgrade_job_clips(job_id: str) -> dict:
    """Re-voice lines that only got Edge's approximation, now that an emotional provider may be back."""
    upgraded = remaining = 0
    async with SessionLocal() as session:
        row = await session.get(Transcription, job_id)
    if row is None:
        return {"upgraded": 0, "remaining": 0}
    for meta_path in sorted(_tts_dir(job_id).glob("*.json")):
        meta = json.loads(meta_path.read_text())
        if not meta.get("degraded"):
            continue
        v = VoiceSpec(meta["gender"], meta["emotion"], meta["voice_index"])
        ref = None
        if meta.get("mode") == "clone":
            sample = _voice_dir(job_id) / f"{re.sub(r'[^A-Za-z0-9_-]', '_', meta['speaker'])}.wav"
            ref = sample if sample.exists() and row.clone_consent_at else None
        try:
            res = await speech.synthesize(meta["text"], meta["language"], v, clone_reference=ref, emotional_only=True)
        except gemini.AIUserError:
            remaining += 1
            continue
        meta_path.with_suffix(".pcm").write_bytes(res.pcm)
        meta.update(provider=res.provider, degraded=False, cloned=res.cloned)
        meta_path.write_text(json.dumps(meta))
        upgraded += 1
    return {"upgraded": upgraded, "remaining": remaining}


@router.post("/transcriptions/{job_id}/speech/upgrade")
@limiter.limit("20/hour")
async def upgrade(request: Request, job_id: str, user: User = Depends(get_current_user),
                  session: AsyncSession = Depends(get_session)):
    await _owned(session, user, job_id)
    return await upgrade_job_clips(job_id)


async def upgrade_all_degraded() -> int:
    """Hourly worker cron: find every job with degraded clips and try to upgrade them."""
    root = get_settings().storage_dir / "tts"
    total = 0
    if not root.exists():
        return 0
    async with SessionLocal() as session:
        ids = set((await session.scalars(select(Transcription.id))).all())
    for job_dir in root.iterdir():
        if job_dir.name in ids and any(json.loads(p.read_text()).get("degraded") for p in job_dir.glob("*.json")):
            total += (await upgrade_job_clips(job_dir.name))["upgraded"]
    return total


@router.post("/romanize")
async def romanize_text(body: RomanizeIn, user: User = Depends(get_current_user)):
    return {"roman": romanize(body.text)}
