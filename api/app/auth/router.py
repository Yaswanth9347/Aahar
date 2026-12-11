from typing import Optional
import uuid

from fastapi import APIRouter, Depends
import httpx
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.logger import record_audit_event
from app.auth.deps import _load_trusted_roles
from app.core.config import get_settings
from app.core.errors import AppError
from app.db.session import AsyncSessionLocal, get_db

router = APIRouter(prefix="/auth", tags=["auth"])

DEFAULT_ADMIN_EMAIL = "admin@gmail.com"
DEFAULT_ADMIN_PASSWORD = "Admin@13"


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=6, max_length=128)
    display_name: Optional[str] = Field(default=None, max_length=120)
    user_type: str = Field(default="general_public", pattern="^(general_public|tribal_community)$")
    community_name: Optional[str] = Field(default=None, max_length=120)
    region: Optional[str] = Field(default=None, max_length=120)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


def _primary_role(roles: frozenset[str]) -> str:
    if "admin" in roles:
        return "admin"
    if "contributor" in roles:
        return "tribal_community"
    return "general_public"


async def ensure_default_admin() -> None:
    """Ensure the single default Admin account (admin@gmail.com) exists and is confirmed."""
    settings = get_settings()
    if not settings.supabase_service_role_key:
        return

    headers = {
        "apikey": settings.supabase_service_role_key,
        "Authorization": f"Bearer {settings.supabase_service_role_key}",
        "Content-Type": "application/json",
    }
    base = settings.supabase_url.rstrip("/")

    async with httpx.AsyncClient(timeout=15.0) as client:
        # Check if admin already exists via GoTrue admin list
        list_resp = await client.get(f"{base}/auth/v1/admin/users", headers=headers, params={"page": 1, "per_page": 200})
        admin_uid: Optional[str] = None
        if list_resp.status_code == 200:
            for u in list_resp.json().get("users", []):
                if (u.get("email") or "").lower() == DEFAULT_ADMIN_EMAIL:
                    admin_uid = u["id"]
                    break

        if not admin_uid:
            create_resp = await client.post(
                f"{base}/auth/v1/admin/users",
                headers=headers,
                json={
                    "email": DEFAULT_ADMIN_EMAIL,
                    "password": DEFAULT_ADMIN_PASSWORD,
                    "email_confirm": True,
                },
            )
            if create_resp.status_code in (200, 201):
                admin_uid = create_resp.json().get("id")
        else:
            # Ensure password & email_confirm stay synced
            await client.put(
                f"{base}/auth/v1/admin/users/{admin_uid}",
                headers=headers,
                json={"password": DEFAULT_ADMIN_PASSWORD, "email_confirm": True},
            )

    if admin_uid:
        async with AsyncSessionLocal() as db:
            await db.execute(
                text(
                    "INSERT INTO public.profiles (id, display_name) VALUES (:uid, 'Aahar Admin') ON CONFLICT (id) DO NOTHING"
                ),
                {"uid": admin_uid},
            )
            await db.execute(
                text(
                    "INSERT INTO public.trusted_roles (id, user_id, role, revoked_at) VALUES (:id, :uid, 'admin', NULL) "
                    "ON CONFLICT (user_id, role) DO UPDATE SET revoked_at = NULL"
                ),
                {"id": str(uuid.uuid4()), "uid": admin_uid},
            )
            await db.commit()


@router.post("/register", status_code=201)
async def register_user(
    payload: RegisterRequest,
    db: AsyncSession = Depends(get_db),
) -> dict:
    settings = get_settings()
    if not settings.supabase_anon_key or not settings.supabase_service_role_key:
        raise AppError(status_code=503, code="AUTH_NOT_CONFIGURED", message="Supabase Auth is not configured.")

    if payload.email.strip().lower() == DEFAULT_ADMIN_EMAIL:
        raise AppError(status_code=403, code="ADMIN_RESERVED", message="This email is reserved for the system administrator.")

    base = settings.supabase_url.rstrip("/")
    admin_headers = {
        "apikey": settings.supabase_service_role_key,
        "Authorization": f"Bearer {settings.supabase_service_role_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=15.0) as client:
        # Create confirmed user via GoTrue Admin API so Sign In works immediately
        create_resp = await client.post(
            f"{base}/auth/v1/admin/users",
            headers=admin_headers,
            json={
                "email": payload.email.strip(),
                "password": payload.password,
                "email_confirm": True,
            },
        )
        if create_resp.status_code >= 400:
            err_json = create_resp.json()
            msg = err_json.get("msg") or err_json.get("message") or "Registration failed (email may already exist)."
            raise AppError(status_code=400, code="REGISTRATION_FAILED", message=msg)

        uid = create_resp.json().get("id")
        if not uid:
            raise AppError(status_code=400, code="REGISTRATION_FAILED", message="Could not create user account.")

        # Immediately sign in to return a valid session token
        login_resp = await client.post(
            f"{base}/auth/v1/token?grant_type=password",
            headers={"apikey": settings.supabase_anon_key, "Content-Type": "application/json"},
            json={"email": payload.email.strip(), "password": payload.password},
        )
        access_token = login_resp.json().get("access_token") if login_resp.status_code == 200 else None

    await db.execute(
        text(
            """
            INSERT INTO public.profiles (id, display_name, community_name, region)
            VALUES (:uid, :name, :comm, :reg)
            ON CONFLICT (id) DO UPDATE SET
                display_name = COALESCE(EXCLUDED.display_name, public.profiles.display_name),
                community_name = COALESCE(EXCLUDED.community_name, public.profiles.community_name),
                region = COALESCE(EXCLUDED.region, public.profiles.region)
            """
        ),
        {
            "uid": uid,
            "name": payload.display_name or payload.email.split("@")[0],
            "comm": payload.community_name,
            "reg": payload.region,
        },
    )

    if payload.user_type == "tribal_community":
        await db.execute(
            text(
                "INSERT INTO public.trusted_roles (id, user_id, role) VALUES (:id, :uid, 'contributor') ON CONFLICT (user_id, role) DO NOTHING"
            ),
            {"id": str(uuid.uuid4()), "uid": uid},
        )

    roles = await _load_trusted_roles(db, uuid.UUID(uid))
    await record_audit_event(
        db,
        actor_id=uid,
        action="user_registered",
        resource_type="profile",
        resource_id=uid,
        outcome="granted",
        metadata={"user_type": payload.user_type},
    )
    await db.commit()

    return {
        "user_id": uid,
        "email": payload.email.strip(),
        "access_token": access_token,
        "primary_role": _primary_role(roles),
        "roles": sorted(roles),
    }


@router.post("/login")
async def login_user(
    payload: LoginRequest,
    db: AsyncSession = Depends(get_db),
) -> dict:
    settings = get_settings()
    if not settings.supabase_anon_key:
        raise AppError(status_code=503, code="AUTH_NOT_CONFIGURED", message="Supabase Auth is not configured.")

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/token?grant_type=password",
            headers={"apikey": settings.supabase_anon_key, "Content-Type": "application/json"},
            json={"email": payload.email.strip(), "password": payload.password},
        )
    if resp.status_code >= 400:
        raise AppError(status_code=401, code="INVALID_CREDENTIALS", message="Invalid email or password.")

    data = resp.json()
    uid = data["user"]["id"]
    roles = await _load_trusted_roles(db, uuid.UUID(uid))
    return {
        "user_id": uid,
        "email": data["user"].get("email", payload.email.strip()),
        "access_token": data["access_token"],
        "primary_role": _primary_role(roles),
        "roles": sorted(roles),
    }
