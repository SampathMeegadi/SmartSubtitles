import pytest

from app.config import get_settings
from app.services import breaker, gemini, speech
from app.services.voice_style import VoiceSpec


@pytest.fixture
def providers(monkeypatch):
    breaker.reset()
    monkeypatch.setattr(get_settings(), "gemini_api_key", "k")

    def set_(value: str):
        monkeypatch.setattr(get_settings(), "tts_providers", value)
    yield set_
    breaker.reset()


async def _ret(v):
    return v


async def test_falls_back_to_edge_when_gemini_fails(monkeypatch, providers):
    providers("gemini,edge")

    async def gemini_busy(*a, **k):
        raise gemini.AIBusyError("busy")

    monkeypatch.setitem(speech.PROVIDERS, "gemini", gemini_busy)
    monkeypatch.setitem(speech.PROVIDERS, "edge", lambda t, lang, v: _ret(f"{lang}:{v.gender}".encode()))
    res = await speech.synthesize("నమస్కారం", None, VoiceSpec("male", "sad"))
    assert res.provider == "edge" and res.pcm == b"telugu:male" and res.degraded


async def test_all_providers_fail_gives_one_readable_error(monkeypatch, providers):
    providers("gemini,edge")

    async def boom(*a, **k):
        raise RuntimeError("nope")

    monkeypatch.setitem(speech.PROVIDERS, "gemini", boom)
    monkeypatch.setitem(speech.PROVIDERS, "edge", boom)
    with pytest.raises(gemini.AIUserError, match="All speech providers failed"):
        await speech.synthesize("hello")


async def test_edge_only_mode_never_calls_gemini(monkeypatch, providers):
    providers("edge")

    async def must_not_run(*a, **k):
        raise AssertionError("gemini called")

    monkeypatch.setitem(speech.PROVIDERS, "gemini", must_not_run)
    monkeypatch.setitem(speech.PROVIDERS, "edge", lambda t, lang, v: _ret(b"ok"))
    res = await speech.synthesize("hello", voice=VoiceSpec(emotion="angry"))
    assert (res.pcm, res.provider) == (b"ok", "edge")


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


def test_unknown_language_falls_back_to_english_voice():
    assert speech.edge_voice("klingon", "female").startswith("en-US")
