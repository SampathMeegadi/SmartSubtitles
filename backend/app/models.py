import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    transcriptions: Mapped[list["Transcription"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class Transcription(Base):
    """One processing job + its result. `segments` is a JSON list of Segment dicts (see schemas.Segment)."""

    __tablename__ = "transcriptions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)

    file_name: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str] = mapped_column(String(100), default="application/octet-stream")
    media_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    source: Mapped[str] = mapped_column(String(20), default="upload")  # upload | url | record | offline

    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)  # queued|processing|done|failed
    progress: Mapped[int] = mapped_column(Integer, default=0)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)

    engine: Mapped[str] = mapped_column(String(20), default="gemini")
    translate_to: Mapped[str | None] = mapped_column(String(50), nullable=True)
    detected_language: Mapped[str | None] = mapped_column(String(100), nullable=True)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    speaker_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    segments: Mapped[list] = mapped_column(JSON, default=list)
    # [{"label": "Speaker 1", "gender": "male|female|unknown"}] — see schemas.Speaker
    speakers: Mapped[list] = mapped_column(JSON, default=list)
    # original link for URL jobs: the worker downloads it (yt-dlp) or hands YouTube straight to Gemini
    source_url: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    # voice cloning is only allowed after the user confirms they have the right to use the voice
    clone_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    user: Mapped[User] = relationship(back_populates="transcriptions")
