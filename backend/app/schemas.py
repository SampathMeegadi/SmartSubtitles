from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


# ---------- Auth ----------
class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    email: str
    created_at: datetime


# ---------- Transcription ----------
class Segment(BaseModel):
    id: int
    speaker: str
    start: float = Field(ge=0, description="seconds")
    end: float = Field(ge=0, description="seconds")
    native: str
    roman: str = ""
    translation: str | None = None


class TranscriptionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    file_name: str
    mime_type: str
    source: str
    status: str
    progress: int
    message: str | None
    engine: str
    detected_language: str | None
    created_at: datetime


class TranscriptionOut(TranscriptionSummary):
    error: str | None
    translate_to: str | None
    confidence: float | None
    speaker_count: int | None
    segments: list[Segment]
    has_media: bool = False


class SegmentsPatch(BaseModel):
    segments: list[Segment]


class FromUrlIn(BaseModel):
    url: str = Field(max_length=2000)
    translate_to: str | None = None


class OfflineImportIn(BaseModel):
    """Result produced in the browser by Whisper (offline mode), synced once back online."""

    file_name: str
    detected_language: str | None = None
    segments: list[Segment]


class TTSIn(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    voice: str | None = None
    style: str | None = Field(default=None, max_length=200, description="e.g. 'Say slowly and clearly'")


class RomanizeIn(BaseModel):
    text: str = Field(max_length=20000)


ExportFormat = Literal["srt", "vtt", "txt", "json"]
TrackKind = Literal["native", "roman", "translation"]
