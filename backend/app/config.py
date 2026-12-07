from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """All runtime configuration. Values come from env vars, backend/.env, or ../.env.local."""

    model_config = SettingsConfigDict(
        env_file=(BACKEND_DIR.parent / ".env.local", BACKEND_DIR / ".env"),
        extra="ignore",
    )

    # --- Gemini (the API key never leaves the server) ---
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.8-flash"
    gemini_tts_model: str = "gemini-3.8-flash-tts"
    gemini_tts_voice: str = "Kore"
    # tried in order when the primary model stays overloaded (503/429) after retries
    gemini_fallback_models: str = "gemini-3.7-flash,gemini-2.5-flash"
    gemini_tts_fallback_models: str = "gemini-3.8-flash-lite-tts,gemini-2.5-flash-preview-tts"
    # text-to-speech provider chain, tried in order: "gemini" (key, best quality), "edge" (free, no key)
    tts_providers: str = "gemini,edge"

    # --- Engine: "gemini" (cloud) or "local" (faster-whisper + pyannote, optional deps) ---
    engine: Literal["gemini", "local"] = "gemini"
    hf_token: str = ""  # needed by pyannote for ENGINE=local diarization

    # --- Infra ---
    database_url: str = f"sqlite+aiosqlite:///{(BACKEND_DIR / 'dev.db').as_posix()}"
    redis_url: str = "redis://localhost:6379"
    # "arq" = jobs go to Redis and run in the worker process; "inline" = run in the API process (dev/tests)
    queue_mode: Literal["arq", "inline"] = "arq"
    auto_create_tables: bool = True  # dev convenience; use Alembic migrations in production

    # --- Security ---
    jwt_secret: str = "change-me-in-production"
    jwt_expire_minutes: int = 60 * 24 * 7
    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    # --- Files ---
    storage_dir: Path = BACKEND_DIR / "storage"
    max_upload_mb: int = 500

    # --- Rate limits (slowapi syntax) ---
    rate_limit_upload: str = "20/hour"
    rate_limit_tts: str = "120/hour"
    rate_limit_auth: str = "10/minute"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.storage_dir.mkdir(parents=True, exist_ok=True)
    return s
