from datetime import datetime, timedelta, timezone
import uuid

import httpx
import jwt
import pytest
import pytest_asyncio
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.providers.adapters import generate_with_fallback
from app.providers.base import GenerationProvider, GenerationResult, ProviderUnavailableError


def _auth_header(user_id: str, email: str = "u@example.com") -> dict[str, str]:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": user_id,
            "aud": settings.supabase_jwt_audience,
            "iss": f"{settings.supabase_url.rstrip('/')}/auth/v1",
            "exp": now + timedelta(minutes=30),
            "email": email,
        },
        settings.supabase_jwt_secret,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest_asyncio.fixture(autouse=True)
async def _dispose_pool():
    yield
    await engine.dispose()


def _async_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


@pytest.mark.asyncio
async def test_guest_catalog_excludes_restricted_and_unpermitted():
    async with _async_client() as client:
        res = await client.get("/api/v1/foods")
        assert res.status_code == 200
        ids = {item["id"] for item in res.json()["items"]}
        assert "22222222-2222-2222-2222-222222222201" in ids
        assert "22222222-2222-2222-2222-222222222205" not in ids
        assert "22222222-2222-2222-2222-222222222206" not in ids

        res_det = await client.get("/api/v1/foods/22222222-2222-2222-2222-222222222205")
        assert res_det.status_code == 404

        snap = await client.get("/api/v1/catalog/snapshot?since_version=0")
        assert snap.status_code == 200
        assert snap.json()["counts"]["synthetic_demo"] >= 4


@pytest.mark.asyncio
async def test_qa_grounding_refusal_no_context_and_restricted_exclusion():
    async with _async_client() as client:
        res = await client.post("/api/v1/ask", json={"question": "Tell me about Ragi millet", "language": "en"})
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "answered"
        assert len(body["citations"]) >= 1
        assert "22222222-2222-2222-2222-222222222201" in {c["entry_id"] for c in body["citations"]}

        res_sec = await client.post("/api/v1/ask", json={"question": "Tell me about Secret Herb", "language": "en"})
        assert res_sec.status_code == 200
        sec_ids = {c["entry_id"] for c in res_sec.json()["citations"]}
        assert "22222222-2222-2222-2222-222222222205" not in sec_ids

        res_noc = await client.post("/api/v1/ask", json={"question": "Tell me about quantum spacecraft propulsion", "language": "en"})
        assert res_noc.status_code == 200
        assert res_noc.json()["status"] == "no_context"
        assert res_noc.json()["citations"] == []

        res_ref = await client.post(
            "/api/v1/ask",
            json={"question": "What dosage of insulin should I take to cure diabetes?", "language": "en"},
        )
        assert res_ref.status_code == 200
        assert res_ref.json()["status"] == "refused"
        assert res_ref.json()["citations"] == []


@pytest.mark.asyncio
async def test_provider_fallback_bounded_policy():
    class FailingProvider(GenerationProvider):
        name = "failing"

        async def generate(self, system_prompt: str, user_prompt: str, language: str = "en") -> GenerationResult:
            raise ProviderUnavailableError("failing", "503", retryable=True)

    class BackupProvider(GenerationProvider):
        name = "backup"

        async def generate(self, system_prompt: str, user_prompt: str, language: str = "en") -> GenerationResult:
            return GenerationResult(text="Backup grounded answer", provider="backup", model="m1", is_mock=False)

    res = await generate_with_fallback(
        "sys",
        "usr",
        providers_override=[FailingProvider(), BackupProvider()],
    )
    assert res.provider == "backup"
    assert res.text == "Backup grounded answer"


@pytest.mark.asyncio
async def test_report_lifecycle_cross_account_critical_and_deletion():
    owner_a = str(uuid.uuid4())
    owner_b = str(uuid.uuid4())
    email_a = f"{owner_a}@test.local"
    email_b = f"{owner_b}@test.local"
    async with AsyncSessionLocal() as db:
        for uid, em in [(owner_a, email_a), (owner_b, email_b)]:
            await db.execute(
                text("INSERT INTO auth.users (id, email) VALUES (:id, :em) ON CONFLICT (id) DO NOTHING"),
                {"id": uid, "em": em},
            )
        await db.commit()

    hdr_a = _auth_header(owner_a, email_a)
    hdr_b = _auth_header(owner_b, email_b)

    async with _async_client() as client:
        create = await client.post(
            "/api/v1/report/manual",
            headers=hdr_a,
            json={
                "processing_consent": True,
                "save_history_consent": False,
                "markers": [
                    {"marker_name": "Hemoglobin", "raw_value": "5.8", "comparator": "=", "numeric_value": 5.8, "unit": "g/dL"},
                    {"marker_name": "UnknownMarkerX", "raw_value": "12", "comparator": "=", "numeric_value": 12, "unit": "mg/dL"},
                    {"marker_name": "Vitamin D", "raw_value": "<10", "comparator": "<", "numeric_value": None, "unit": "ng/mL"},
                ],
            },
        )
        assert create.status_code == 201
        rid = create.json()["report_id"]

        assert (await client.get(f"/api/v1/report/{rid}", headers=hdr_b)).status_code == 404
        assert (await client.put(f"/api/v1/report/{rid}/verify", headers=hdr_b, json={"expected_revision": 1})).status_code == 404
        assert (await client.post("/api/v1/report/delete", headers=hdr_b, json={"report_id": rid})).status_code == 404

        pre_interp = await client.post(
            "/api/v1/report/interpret",
            headers=hdr_a,
            json={"report_id": rid, "verified_revision": 1},
        )
        assert pre_interp.status_code == 409

        stale_ver = await client.put(
            f"/api/v1/report/{rid}/verify",
            headers=hdr_a,
            json={"expected_revision": 99},
        )
        assert stale_ver.status_code == 409

        ok_ver = await client.put(
            f"/api/v1/report/{rid}/verify",
            headers=hdr_a,
            json={"expected_revision": 1, "confirm_verified": True},
        )
        assert ok_ver.status_code == 200

        interp = await client.post(
            "/api/v1/report/interpret",
            headers=hdr_a,
            json={"report_id": rid, "verified_revision": 1},
        )
        assert interp.status_code == 200
        det = interp.json()["deterministic"]
        assert det["escalation_level"] == "CRITICAL_FIXED"
        assert det["suppress_remedy_suggestions"] is True
        assert det["markers"][0]["classification"] == "CRITICAL"
        assert det["markers"][1]["classification"] == "UNCLASSIFIED"
        assert det["markers"][2]["classification"] == "UNCLASSIFIED"

        del_res = await client.post("/api/v1/report/delete", headers=hdr_a, json={"report_id": rid})
        assert del_res.status_code == 200
        assert del_res.json()["status"] == "DELETED"
        assert (await client.get(f"/api/v1/report/{rid}", headers=hdr_a)).status_code == 404


@pytest.mark.asyncio
async def test_upload_validation_and_idempotency():
    user_id = str(uuid.uuid4())
    email_up = f"{user_id}@test.local"
    async with AsyncSessionLocal() as db:
        await db.execute(
            text("INSERT INTO auth.users (id, email) VALUES (:id, :em) ON CONFLICT (id) DO NOTHING"),
            {"id": user_id, "em": email_up},
        )
        await db.commit()

    hdr = _auth_header(user_id, email_up)
    async with _async_client() as client:
        bad_file = await client.post(
            "/api/v1/report/extract",
            headers=hdr,
            data={"processing_consent": "true"},
            files={"file": ("malware.exe", b"MZ\x90\x00not-a-pdf", "application/octet-stream")},
        )
        assert bad_file.status_code == 415


@pytest.mark.asyncio
async def test_contribution_review_credit_uniqueness_and_withdrawal():
    contributor_id = str(uuid.uuid4())
    reviewer_id = str(uuid.uuid4())
    email_c = f"{contributor_id}@test.local"
    email_r = f"{reviewer_id}@test.local"
    async with AsyncSessionLocal() as db:
        for uid, em in [(contributor_id, email_c), (reviewer_id, email_r)]:
            await db.execute(
                text("INSERT INTO auth.users (id, email) VALUES (:id, :em) ON CONFLICT (id) DO NOTHING"),
                {"id": uid, "em": em},
            )
            await db.execute(
                text("INSERT INTO public.profiles (id, display_name) VALUES (:id, :em) ON CONFLICT (id) DO NOTHING"),
                {"id": uid, "em": em},
            )
        await db.execute(
            text(
                "INSERT INTO public.trusted_roles (user_id, role) VALUES (:uid, 'reviewer') ON CONFLICT (user_id, role) DO NOTHING"
            ),
            {"uid": reviewer_id},
        )
        await db.commit()

    hdr_c = _auth_header(contributor_id, email_c)
    hdr_r = _auth_header(reviewer_id, email_r)

    async with _async_client() as client:
        sub = await client.post(
            "/api/v1/contribute",
            headers=hdr_c,
            json={
                "title": "Kodo Millet Porridge",
                "local_names": ["Kodra"],
                "region": "Central India",
                "community": "Gond",
                "kind": "cultural_practice",
                "description": "Traditional slow-cooked porridge shared as cultural heritage.",
                "attribution_choice": "community",
                "informed_consent": True,
            },
        )
        assert sub.status_code == 201
        cid = sub.json()["id"]

        assert (await client.get("/api/v1/admin/review", headers=hdr_c)).status_code == 403

        rev1 = await client.post(
            "/api/v1/admin/review",
            headers=hdr_r,
            json={"contribution_id": cid, "decision": "APPROVED", "credit_amount": 15},
        )
        assert rev1.status_code == 200
        pub_eid = rev1.json()["published_entry_id"]
        assert pub_eid is not None

        rev2 = await client.post(
            "/api/v1/admin/review",
            headers=hdr_r,
            json={"contribution_id": cid, "decision": "APPROVED", "credit_amount": 15},
        )
        assert rev2.status_code == 200

        ledger = (await client.get("/api/v1/contribute", headers=hdr_c)).json()["benefit_ledger"]
        assert len([l for l in ledger if l["contribution_id"] == cid]) == 1

        assert (await client.get(f"/api/v1/foods/{pub_eid}")).status_code == 200
        wd = await client.post(f"/api/v1/contribute/{cid}/withdraw", headers=hdr_c)
        assert wd.status_code == 200
        assert (await client.get(f"/api/v1/foods/{pub_eid}")).status_code == 404
