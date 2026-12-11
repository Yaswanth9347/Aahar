from datetime import datetime, timedelta, timezone
import uuid

from fastapi.testclient import TestClient
import jwt

from app.core.config import get_settings
from app.main import app


def _make_token(user_id: str, secret: str, issuer: str, audience: str = "authenticated", expired: bool = False) -> str:
    now = datetime.now(timezone.utc)
    exp = now - timedelta(minutes=5) if expired else now + timedelta(minutes=30)
    payload = {
        "sub": user_id,
        "aud": audience,
        "iss": issuer,
        "exp": exp,
        "email": "test@example.com",
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def test_healthz():
    client = TestClient(app)
    res = client.get("/api/v1/healthz")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_me_requires_auth():
    client = TestClient(app)
    res = client.get("/api/v1/me")
    assert res.status_code == 401
    body = res.json()
    assert body["code"] == "AUTHENTICATION_REQUIRED"
    assert "request_id" in body


def test_invalid_or_expired_jwt_rejected(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "test-secret-key-32-bytes-minimum!!")
    monkeypatch.setenv("SUPABASE_URL", "http://127.0.0.1:54321")
    get_settings.cache_clear()

    client = TestClient(app)
    bad_sig = _make_token(str(uuid.uuid4()), "wrong-secret", "http://127.0.0.1:54321/auth/v1")
    res = client.get("/api/v1/me", headers={"Authorization": f"Bearer {bad_sig}"})
    assert res.status_code == 401
    assert res.json()["code"] == "INVALID_TOKEN"

    expired = _make_token(
        str(uuid.uuid4()),
        "test-secret-key-32-bytes-minimum!!",
        "http://127.0.0.1:54321/auth/v1",
        expired=True,
    )
    res2 = client.get("/api/v1/me", headers={"Authorization": f"Bearer {expired}"})
    assert res2.status_code == 401
    assert res2.json()["code"] == "INVALID_TOKEN"

    get_settings.cache_clear()
