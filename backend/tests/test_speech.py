import pytest

from app.config import get_settings
from app.services import gemini, speech


@pytest.fixture
def providers(monkeypatch):
    def set_(value: str):
        monkeypatch.setattr(get_settings(), "tts_providers", value)
    return set_


async def test_falls_back_to_edge_when_gemini_fails(monkeypatch, providers):
    providers("gemini,edge")

    async def gemini_busy(*a, **k):
        raise gemini.AIBusyError("busy")

    monkeypatch.setattr(gemini, "synthesize_speech", gemini_busy)
    monkeypatch.setattr(speech, "_edge", lambda t, l, v: _ret(f"{l}:{v}".encode()))
    pcm, provider = await speech.synthesize("నమస్కారం", None, 1)
    assert provider == "edge" and pcm == b"telugu:1"


async def test_all_providers_fail_gives_one_readable_error(monkeypatch, providers):
    providers("gemini,edge")

    async def boom(*a, **k):
        raise RuntimeError("nope")

    monkeypatch.setattr(gemini, "synthesize_speech", boom)
    monkeypatch.setattr(speech, "_edge", boom)
    with pytest.raises(gemini.AIUserError, match="All speech providers failed"):
        await speech.synthesize("hello")


async def test_edge_only_mode_never_calls_gemini(monkeypatch, providers):
    providers("edge")

    async def must_not_run(*a, **k):
        raise AssertionError("gemini called")

    monkeypatch.setattr(gemini, "synthesize_speech", must_not_run)
    monkeypatch.setattr(speech, "_edge", lambda t, l, v: _ret(b"ok"))
    assert await speech.synthesize("hello") == (b"ok", "edge")


async def _ret(v):
    return v


@pytest.mark.parametrize(
    "text,hint,expected",
    [
        ("నమస్కారం", None, "telugu"),
        ("नमस्ते", None, "hindi"),
        ("नमस्ते", "Marathi", "marathi"),  # hint beats script (Devanagari is shared)
        ("hello", "English", "english"),
        ("hola", "spa", "spanish"),
        ("hello", None, "english"),
        ("எப்படி", "Tamil (India)", "tamil"),
    ],
)
def test_resolve_language(text, hint, expected):
    assert speech.resolve_language(text, hint) == expected


def test_speakers_get_alternating_voices():
    assert speech.edge_voice("telugu", 0) == "te-IN-ShrutiNeural"
    assert speech.edge_voice("telugu", 1) == "te-IN-MohanNeural"
    assert speech.edge_voice("klingon", 0).startswith("en-US")  # unknown -> English
