import os
import tempfile
from pathlib import Path

# Configure BEFORE the app is imported: throwaway SQLite DB, inline queue, no real API key.
_tmp = Path(tempfile.mkdtemp())
os.environ.update(
    DATABASE_URL=f"sqlite+aiosqlite:///{(_tmp / 'test.db').as_posix()}",
    STORAGE_DIR=str(_tmp / "storage"),
    QUEUE_MODE="inline",
    GEMINI_API_KEY="test-key",
    JWT_SECRET="test-secret",
    RATE_LIMIT_UPLOAD="1000/minute",
    RATE_LIMIT_AUTH="1000/minute",
    RATE_LIMIT_TTS="1000/minute",
)

import httpx  # noqa: E402
import pytest  # noqa: E402

from app.db import create_all  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
async def _db():
    await create_all()


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest.fixture
async def auth_client(client):
    import uuid

    r = await client.post(
        "/api/auth/register", json={"email": f"u{uuid.uuid4().hex[:8]}@example.com", "password": "password123"}
    )
    client.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    return client
