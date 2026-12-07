import logging

from google.genai import errors

from app.config import get_settings
from app.main import _RedactQueryAuth
from app.services import gemini


class _FakeModels:
    def __init__(self, busy: set[str]):
        self.busy, self.calls = busy, []

    async def generate_content(self, model, contents, config):
        self.calls.append(model)
        if model in self.busy:
            raise errors.APIError(503, {"error": {"code": 503, "message": "high demand", "status": "UNAVAILABLE"}})
        return f"ok:{model}"


class _FakeClient:
    def __init__(self, busy):
        self.aio = type("A", (), {})()
        self.aio.models = _FakeModels(busy)


async def test_falls_back_to_next_model_when_primary_is_overloaded(monkeypatch):
    monkeypatch.setattr(gemini.asyncio, "sleep", lambda *_: _noop())
    client = _FakeClient(busy={"primary"})
    switched = []

    async def on_switch(m):
        switched.append(m)

    out = await gemini._generate_with_fallback(client, ["primary", "backup"], "x", None, on_switch)
    assert out == "ok:backup"
    assert client.aio.models.calls == ["primary"] * 2 + ["backup"]  # retried, then switched
    assert switched == ["backup"]


async def test_all_models_busy_raises_friendly_error(monkeypatch):
    monkeypatch.setattr(gemini.asyncio, "sleep", lambda *_: _noop())
    client = _FakeClient(busy={"a", "b"})
    try:
        await gemini._generate_with_fallback(client, ["a", "b"], "x", None)
    except gemini.AIBusyError as e:
        assert "busy" in str(e)
    else:
        raise AssertionError("expected AIBusyError")


async def _noop():
    return None


def test_model_chain_dedupes():
    assert gemini._model_chain("a", "b, a ,c,") == ["a", "b", "c"]
    assert get_settings().gemini_fallback_models  # configured by default


def test_access_log_redacts_query_auth():
    rec = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s "%s"', ("1.2.3.4", "GET /x?token=abc.def&kind=n"), None)
    _RedactQueryAuth().filter(rec)
    assert rec.getMessage() == '1.2.3.4 "GET /x?token=[redacted]&kind=n"'


async def test_network_errors_retry_then_explain_without_model_hopping(monkeypatch):
    monkeypatch.setattr(gemini.asyncio, "sleep", lambda *_: _noop())
    calls = []

    class Net:
        async def generate_content(self, model, contents, config):
            calls.append(model)
            raise OSError("getaddrinfo failed")

    client = type("C", (), {})()
    client.aio = type("A", (), {})()
    client.aio.models = Net()
    try:
        await gemini._generate_with_fallback(client, ["a", "b"], "x", None)
    except gemini.AIBusyError:
        raise AssertionError("network failure must not look like an overloaded model")
    except gemini.AIUserError as e:
        assert "network" in str(e)
    assert calls == ["a"] * 2  # retried on the same model, no fallback hop


async def test_daily_quota_skips_retries_and_moves_to_next_model(monkeypatch):
    monkeypatch.setattr(gemini.asyncio, "sleep", lambda *_: _noop())
    calls = []

    class Q:
        async def generate_content(self, model, contents, config):
            calls.append(model)
            if model == "a":
                raise errors.APIError(429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED",
                                                      "message": "quota GenerateRequestsPerDayPerProjectPerModel-FreeTier"}})
            return "ok"

    client = type("C", (), {})()
    client.aio = type("A", (), {})()
    client.aio.models = Q()
    assert await gemini._generate_with_fallback(client, ["a", "b"], "x", None) == "ok"
    assert calls == ["a", "b"]  # exactly one call to the exhausted model


def test_quota_error_opens_breaker_for_an_hour():
    from app.services import breaker

    breaker.reset()
    breaker.record_failure("gemini", gemini.AIQuotaError(gemini.QUOTA_MESSAGE))
    assert not breaker.available("gemini")
    assert breaker._open_until["gemini"] - __import__("time").monotonic() > 3000
    breaker.reset()
