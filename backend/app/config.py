import logging
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
ENV_FILES = (BACKEND_DIR.parent / ".env.local", BACKEND_DIR / ".env")
log = logging.getLogger(__name__)

# values from .env.example that mean "not configured"
_PLACEHOLDERS: dict[str, tuple[str, ...]] = {
    "gemini_api_key": ("your-", "<", "changeme"),
    "jwt_secret": ("generate-with", "<", "changeme"),
    "tts_openai_api_key": ("your-", "<"),
    "elevenlabs_api_key": ("your-", "<"),
}


def _env_file_value(name: str) -> str | None:
    """First real (non-placeholder) value for `name` across the env files, in load order."""
    from dotenv import dotenv_values

    for path in ENV_FILES:
        if path.exists():
            v = (dotenv_values(path).get(name.upper()) or "").strip()
            if v and not v.lower().startswith(_PLACEHOLDERS.get(name, ())):
                return v
    return None


class Settings(BaseSettings):
    """All runtime configuration. Values come from env vars, backend/.env, or ../.env.local."""

    model_config = SettingsConfigDict(
        env_file=ENV_FILES,
        env_ignore_empty=True,  # "JWT_SECRET=" must mean "unset", never an empty signing secret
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
    # text-to-speech provider chain, tried in order (unconfigured ones are skipped automatically):
    # gemini (free tier) · parler (local GPU, HF_TOKEN) · openai (any OpenAI-compatible key) · elevenlabs (key) · edge (free)
    tts_providers: str = "gemini,parler,openai,elevenlabs,edge"
    emotion_routing: bool = True  # neutral lines go to free Edge first to save emotional quota
    # OpenAI-compatible speech endpoint: OpenAI, OpenRouter (https://openrouter.ai/api/v1), Groq …
    tts_openai_base_url: str = "https://api.openai.com/v1"
    tts_openai_api_key: str = ""
    tts_openai_model: str = "gpt-4o-mini-tts"
    elevenlabs_api_key: str = ""
    elevenlabs_model: str = "eleven_v3"
    elevenlabs_voice_female: str = ""
    elevenlabs_voice_male: str = ""
    # OpenVoice V2 cloning (requirements-voice.txt). Still needs per-transcription consent.
    voice_cloning: bool = True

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
    max_url_minutes: int = 60
    ffmpeg_path: str = ""  # auto-detected (PATH, then winget install folder) when empty

    # --- Rate limits (slowapi syntax) ---
    rate_limit_upload: str = "20/hour"
    rate_limit_tts: str = "120/hour"
    rate_limit_auth: str = "10/minute"

    @model_validator(mode="after")
    def _ignore_placeholders(self) -> "Settings":
        """A copied .env.example must not silently override real values (e.g. the key in .env.local)."""
        for name, prefixes in _PLACEHOLDERS.items():
            value = getattr(self, name)
            if isinstance(value, str) and value.lower().startswith(prefixes):
                log.warning("%s in your env file is still the example placeholder — ignoring it", name.upper())
                env_value = _env_file_value(name)  # fall back to the earlier file (.env.local) if it has a real one
                setattr(self, name, env_value or self.model_fields[name].default)
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.storage_dir.mkdir(parents=True, exist_ok=True)
    return s
