from datetime import datetime, timedelta, timezone
import uuid

import httpx
import jwt
import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import AsyncSessionLocal, engine
from app.main import app


def _auth_header(user_id: str, email: str) -> dict[str, str]:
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


@pytest.mark.asyncio
async def test_v2_rag_discover_like_save_and_admin_delete():
    user_id = str(uuid.uuid4())
    admin_id = str(uuid.uuid4())
    async with AsyncSessionLocal() as db:
        for uid in (user_id, admin_id):
            await db.execute(
                text("INSERT INTO auth.users (id, email) VALUES (:id, :em) ON CONFLICT (id) DO NOTHING"),
                {"id": uid, "em": f"{uid}@test.local"},
            )
            await db.execute(
                text("INSERT INTO public.profiles (id, display_name) VALUES (:id, :em) ON CONFLICT (id) DO NOTHING"),
                {"id": uid, "em": f"{uid}@test.local"},
            )
        await db.execute(
            text("INSERT INTO public.trusted_roles (user_id, role) VALUES (:uid, 'admin') ON CONFLICT (user_id, role) DO NOTHING"),
            {"uid": admin_id},
        )
        await db.commit()

    hdr_u = _auth_header(user_id, f"{user_id}@test.local")
    hdr_a = _auth_header(admin_id, f"{admin_id}@test.local")

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        # 1. RAG discovery over ELR-1000 sample recipes (Jharkhand Mahua Laddu)
        disc = await client.post(
            "/api/v1/rag/discover",
            headers=hdr_u,
            json={"query": "Jharkhand mahua sesame laddu", "language": "en"},
        )
        assert disc.status_code == 200
        body = disc.json()
        assert body["status"] == "answered"
        assert any(r["id"] == "33333333-3333-3333-3333-333333333001" for r in body["recipes"])

        # 2. Like & Save recipe
        lk = await client.post("/api/v1/foods/33333333-3333-3333-3333-333333333001/like", headers=hdr_u)
        assert lk.status_code == 200 and lk.json()["liked"] is True

        sv = await client.post("/api/v1/foods/33333333-3333-3333-3333-333333333001/save", headers=hdr_u)
        assert sv.status_code == 200 and sv.json()["saved"] is True

        saved_list = await client.get("/api/v1/saved-recipes", headers=hdr_u)
        assert saved_list.status_code == 200
        assert any(r["id"] == "33333333-3333-3333-3333-333333333001" for r in saved_list.json()["items"])

        # 3. Admin deletes a recipe -> removed from RAG & search + recorded in audit log
        # Create a temporary entry to delete without disturbing the seed fixture
        temp_id = str(uuid.uuid4())
        async with AsyncSessionLocal() as db:
            await db.execute(
                text(
                    """
                    INSERT INTO public.knowledge_entries
                        (id, slug, title, kind, summary, source_id, attribution, review_status, is_restricted, is_current, version)
                    VALUES
                        (:id, :slug, 'Temp Delete Test Recipe', 'recipe', 'Temporary recipe for deletion audit test',
                         '11111111-1111-1111-1111-111111111200', 'Test', 'APPROVED', false, true, 1)
                    """
                ),
                {"id": temp_id, "slug": f"temp-{temp_id[:8]}"},
            )
            await db.commit()

        del_res = await client.delete(f"/api/v1/admin/recipes/{temp_id}", headers=hdr_a)
        assert del_res.status_code == 200
        assert del_res.json()["removed_from_rag"] is True
        assert (await client.get(f"/api/v1/foods/{temp_id}")).status_code == 404

        audit = await client.get("/api/v1/admin/audit", headers=hdr_a)
        assert audit.status_code == 200
        assert any(ev["action"] == "recipe_deleted" and ev["resource_id"] == temp_id for ev in audit.json()["events"])

    await engine.dispose()
