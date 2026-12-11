from contextlib import asynccontextmanager
import uuid

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import AuthenticatedUser, get_current_user
from app.auth.router import ensure_default_admin, router as auth_router
from app.catalog.router import router as catalog_router
from app.core.config import get_settings
from app.core.errors import (
    AppError,
    app_error_handler,
    http_exception_handler,
    unhandled_exception_handler,
)
from app.db.session import get_db
from app.reports.router import router as reports_router
from app.retrieval.router import router as retrieval_router
from app.review.router import router as review_router

settings = get_settings()

@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        await ensure_default_admin()
    except Exception:
        pass
    yield


app = FastAPI(
    title="Aahar API",
    version="0.2.0",
    description="Bridging Nutritional Health & Traditional Knowledge",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    rid = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    request.state.request_id = rid
    response = await call_next(request)
    response.headers["X-Request-ID"] = rid
    return response


app.add_exception_handler(AppError, app_error_handler)
app.add_exception_handler(HTTPException, http_exception_handler)
app.add_exception_handler(Exception, unhandled_exception_handler)

app.include_router(auth_router, prefix=settings.api_prefix)
app.include_router(catalog_router, prefix=settings.api_prefix)
app.include_router(retrieval_router, prefix=settings.api_prefix)
app.include_router(reports_router, prefix=settings.api_prefix)
app.include_router(review_router, prefix=settings.api_prefix)


@app.get(f"{settings.api_prefix}/healthz")
async def healthz() -> dict:
    return {"status": "ok", "demo_mode": settings.demo_mode}


@app.get(f"{settings.api_prefix}/providers/status")
async def providers_status() -> dict:
    cfg = get_settings()
    return {
        "demo_mode": cfg.demo_mode,
        "providers": {
            "gemini": {"configured": bool(cfg.gemini_api_key), "chat_model": cfg.gemini_chat_model, "embedding_model": cfg.gemini_embedding_model},
            "groq": {"configured": bool(cfg.groq_api_key), "chat_model": cfg.groq_chat_model},
            "sarvam": {"configured": bool(cfg.sarvam_api_key), "chat_model": cfg.sarvam_chat_model},
            "openrouter": {"configured": bool(cfg.openrouter_api_key), "chat_model": cfg.openrouter_chat_model},
            "huggingface": {"configured": bool(cfg.huggingface_api_key), "chat_model": cfg.huggingface_chat_model},
        },
        "english_route": cfg.english_route_list,
        "indic_route": cfg.indic_route_list,
    }


@app.get(f"{settings.api_prefix}/readyz")
async def readyz(db: AsyncSession = Depends(get_db)) -> dict:
    try:
        await db.execute(text("SELECT 1"))
        tbl_check = await db.execute(
            text(
                "SELECT count(*) FROM information_schema.tables "
                "WHERE table_schema = 'public' AND table_name IN ('profiles', 'knowledge_entries', 'reports')"
            )
        )
        count = tbl_check.scalar_one()
        if count < 3:
            raise AppError(
                status_code=503,
                code="SCHEMA_NOT_READY",
                message="Database migrations have not been applied.",
                retryable=True,
            )
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            status_code=503,
            code="DATABASE_UNAVAILABLE",
            message="Database connection is not ready.",
            retryable=True,
        ) from exc
    return {"status": "ready", "database": "connected"}


@app.get(f"{settings.api_prefix}/me")
async def get_me(user: AuthenticatedUser = Depends(get_current_user)) -> dict:
    return {
        "user_id": str(user.user_id),
        "email": user.email,
        "roles": sorted(user.roles),
    }
