import asyncio

import pytest

from app.config import get_settings
from app.services import gemini


@pytest.fixture
def fake_gemini(monkeypatch):
    async def fake_transcribe(path, mime, translate_to, progress):
        await progress(50, "fake")
        return gemini._GResult(
            detected_language="Telugu",
            confidence_score=0.93,
            speaker_count=2,
            speakers=[gemini._GSpeaker(label="Speaker 1", gender="male"),
                      gemini._GSpeaker(label="Speaker 2", gender="female")],
            segments=[
                gemini._GSegment(speaker="Speaker 1", start_seconds=0, end_seconds=1.5, native="నువ్వు ఏం చేస్తున్నావ్",
                                 roman="nuvvu em chestunnav", type="speech", emotion="surprised",
                                 translation="What are you doing?" if translate_to else None),
                # leaked native script in `roman` must be repaired by the pipeline
                gemini._GSegment(speaker="Speaker 2", start_seconds=1.6, end_seconds=3, native="ఇంటికి", roman="ఇంటికి",
                                 type="speech", emotion="neutral"),
                # laughter: no words, must stay silent in the dub
                gemini._GSegment(speaker="Speaker 2", start_seconds=3.2, end_seconds=4, native="", roman="",
                                 type="event", event="laughter", emotion="happy"),
            ],
        )

    async def fake_tts(text, voice=None, style=None):
        return b"\x00\x01" * 2400  # 0.1 s of PCM

    monkeypatch.setattr(gemini, "transcribe_file", fake_transcribe)
    monkeypatch.setattr(gemini, "synthesize_speech", fake_tts)
    # keep tests offline: only the (faked) Gemini voice, never the real Edge service
    monkeypatch.setattr(get_settings(), "tts_providers", "gemini")


async def _wait_done(c, job_id):
    for _ in range(50):
        r = await c.get(f"/api/transcriptions/{job_id}")
        if r.json()["status"] in ("done", "failed"):
            return r.json()
        await asyncio.sleep(0.05)
    raise AssertionError("job never finished")


async def test_health(client):
    r = await client.get("/api/health")
    assert r.status_code == 200 and r.json()["gemini_configured"] is True


async def test_auth_required(client):
    assert (await client.get("/api/transcriptions")).status_code == 401


async def test_register_login_me(client):
    body = {"email": "Login@Example.com", "password": "password123"}
    assert (await client.post("/api/auth/register", json=body)).status_code == 201
    assert (await client.post("/api/auth/register", json=body)).status_code == 409
    bad = await client.post("/api/auth/login", data={"username": "login@example.com", "password": "nope-nope"})
    assert bad.status_code == 401
    ok = await client.post("/api/auth/login", data={"username": "login@example.com", "password": "password123"})
    token = ok.json()["access_token"]
    me = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.json()["email"] == "login@example.com"


async def test_full_flow(auth_client, fake_gemini):
    c = auth_client
    r = await c.post(
        "/api/transcriptions",
        files={"file": ("clip.wav", b"RIFF....fake", "audio/wav")},
        data={"translate_to": "English"},
    )
    assert r.status_code == 201, r.text
    job = await _wait_done(c, r.json()["id"])
    assert job["status"] == "done"
    assert job["detected_language"] == "Telugu"
    assert job["segments"][0]["translation"] == "What are you doing?"
    assert job["segments"][1]["roman"].isascii()  # repaired
    assert job["has_media"] is True

    srt = await c.get(f"/api/transcriptions/{job['id']}/export", params={"format": "srt", "kind": "roman"})
    assert srt.status_code == 200 and "nuvvu em chestunnav" in srt.text
    assert "attachment" in srt.headers["content-disposition"]

    # edit a segment in the subtitle editor
    segs = job["segments"]
    segs[0]["roman"] = "nuvvu em chestunnaav"
    p = await c.patch(f"/api/transcriptions/{job['id']}/segments", json={"segments": segs})
    assert p.json()["segments"][0]["roman"] == "nuvvu em chestunnaav"

    # audio-to-audio
    speech = await c.get(f"/api/transcriptions/{job['id']}/segments/0/speech")
    assert speech.status_code == 200 and speech.content[:4] == b"RIFF"
    dub = await c.get(f"/api/transcriptions/{job['id']}/dub", params={"kind": "translation"})
    assert dub.status_code == 400  # segment 2 has no translation -> refuse before spending TTS
    # new fields survive the round trip
    assert job["speakers"] == [{"label": "Speaker 1", "gender": "male"}, {"label": "Speaker 2", "gender": "female"}]
    assert job["segments"][2] == {**job["segments"][2], "type": "event", "event": "laughter", "native": "[laughter]"}
    assert job["segments"][0]["emotion"] == "surprised"
    dub = await c.get(f"/api/transcriptions/{job['id']}/dub", params={"kind": "native"})
    assert dub.status_code == 200 and dub.content[:4] == b"RIFF"

    listing = await c.get("/api/transcriptions")
    assert any(x["id"] == job["id"] for x in listing.json())

    assert (await c.delete(f"/api/transcriptions/{job['id']}")).status_code == 204
    assert (await c.get(f"/api/transcriptions/{job['id']}")).status_code == 404


async def test_rejects_unsupported_type(auth_client):
    r = await auth_client.post("/api/transcriptions", files={"file": ("x.exe", b"MZ", "application/x-msdownload")})
    assert r.status_code == 415


async def test_url_ssrf_guard(auth_client):
    r = await auth_client.post("/api/transcriptions/from-url", json={"url": "http://127.0.0.1/secret.mp3"})
    assert r.status_code == 400
    r = await auth_client.post("/api/transcriptions/from-url", json={"url": "file:///etc/passwd"})
    assert r.status_code == 400


async def test_other_users_cannot_read(client, auth_client, fake_gemini):
    r = await auth_client.post("/api/transcriptions", files={"file": ("a.mp3", b"x", "audio/mpeg")})
    job_id = r.json()["id"]
    other = await client.post("/api/auth/register", json={"email": "other@example.com", "password": "password123"})
    r2 = await client.get(
        f"/api/transcriptions/{job_id}", headers={"Authorization": f"Bearer {other.json()['access_token']}"}
    )
    assert r2.status_code == 404


async def test_offline_import(auth_client):
    r = await auth_client.post(
        "/api/transcriptions/import",
        json={"file_name": "rec.webm", "segments": [{"id": 0, "speaker": "Speaker 1", "start": 0, "end": 1, "native": "नमस्ते"}]},
    )
    assert r.status_code == 201
    assert r.json()["segments"][0]["roman"].isascii()
