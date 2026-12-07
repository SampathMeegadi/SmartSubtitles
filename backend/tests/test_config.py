from app.config import Settings


def test_example_placeholders_never_override_real_values(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "your-key-from-aistudio.google.com")
    monkeypatch.setenv("JWT_SECRET", 'generate-with: python -c "import secrets"')
    s = Settings(_env_file=None)
    assert not s.gemini_api_key.startswith("your-")
    assert s.jwt_secret == "change-me-in-production"  # default, which production startup refuses


def test_empty_values_mean_unset(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "")
    monkeypatch.setenv("MAX_UPLOAD_MB", "")
    s = Settings(_env_file=None)
    assert s.jwt_secret == "change-me-in-production" and s.max_upload_mb == 500
