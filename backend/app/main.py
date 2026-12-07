import logging
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from .config import get_settings
from .db import create_all
from .ratelimit import limiter
from .routers import auth, transcriptions
from .routers import speech as speech_router
from .services import local_voice, media, speech
from .workers.queue import close_queue

logging.basicConfig(level=logging.INFO)


class _RedactQueryAuth(logging.Filter):
    """Media/SSE URLs carry ?token=<jwt> (browsers can't set headers there) — keep JWTs out of logs."""

    _pat = re.compile(r"(token=)[^&\s\"]+")

    def filter(self, record: logging.LogRecord) -> bool:
        if record.args:
            record.args = tuple(self._pat.sub(r"\1[redacted]", a) if isinstance(a, str) else a for a in record.args)
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactQueryAuth())


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    if s.jwt_secret == "change-me-in-production" and not s.database_url.startswith("sqlite"):
        raise RuntimeError("Set JWT_SECRET before running against a real database.")
    if s.auto_create_tables:
        await create_all()
    yield
    await close_queue()


app = FastAPI(title="SmartSubtitles API", version="2.0.0", lifespan=lifespan)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(transcriptions.router)
app.include_router(speech_router.router)


@app.get("/api/health")
async def health():
    s = get_settings()
    return {
        "status": "ok",
        "engine": s.engine,
        "queue": s.queue_mode,
        "model": s.gemini_model,
        "tts_model": s.gemini_tts_model,
        "gemini_configured": bool(s.gemini_api_key),
        "features": {
            "url_downloads": True,
            "ffmpeg": media.has_ffmpeg(),
            "voice_cloning": local_voice.cloning_available(),
            "tts_providers": [p for p in s.tts_providers.split(",") if speech.configured(p.strip())],
        },
    }
