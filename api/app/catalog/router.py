import json
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Query, Response
import httpx
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import AuthenticatedUser, get_current_user, get_optional_user
from app.core.config import get_settings
from app.core.errors import AppError
from app.db.session import get_db
from app.providers.hf_datasets import fetch_hf_catalog_recipes, get_cached_hf_recipe, hf_entry_uuid

_HF_SOURCE_ID = str(uuid.uuid5(uuid.NAMESPACE_URL, "aahar-hf-dataset-source"))


async def _resolve_entry_uuid(db: AsyncSession, entry_id: str) -> uuid.UUID:
    """Resolve a UUID or hf-* recipe ID and ensure cached Hugging Face entries exist in knowledge_entries."""
    cached = get_cached_hf_recipe(entry_id)
    try:
        resolved = uuid.UUID(entry_id)
    except ValueError as exc:
        if entry_id.startswith("hf-"):
            resolved = hf_entry_uuid(entry_id)
        else:
            raise AppError(status_code=400, code="INVALID_ENTRY_ID", message="Invalid recipe ID.") from exc

    if cached is not None:
        exists = (
            await db.execute(
                text("SELECT 1 FROM public.knowledge_entries WHERE id = :id"),
                {"id": str(resolved)},
            )
        ).first()
        if not exists:
            await db.execute(
                text(
                    """
                    INSERT INTO public.sources
                        (id, name, citation, url, provenance, license, permission_status, attribution, is_synthetic_demo)
                    VALUES
                        (:sid, :name, :citation, :url, :prov, :lic, 'permitted', :attr, false)
                    ON CONFLICT (id) DO NOTHING
                    """
                ),
                {
                    "sid": _HF_SOURCE_ID,
                    "name": "Hugging Face Dataset",
                    "citation": cached.get("source_citation") or "Hugging Face Dataset",
                    "url": "https://huggingface.co/datasets",
                    "prov": "Hugging Face Dataset Viewer API",
                    "lic": "Dataset License",
                    "attr": cached.get("attribution") or "Hugging Face Dataset",
                },
            )
            await db.execute(
                text(
                    """
                    INSERT INTO public.knowledge_entries
                        (id, slug, title, local_names, language, region, kind, summary, ingredients, method,
                         media_attachments, source_id, attribution, review_status, is_restricted, is_current, is_synthetic_demo)
                    VALUES
                        (:id, :slug, :title, CAST(:local_names AS jsonb), :lang, :region, 'recipe', :summary,
                         CAST(:ingredients AS jsonb), :method, CAST(:media AS jsonb), :sid, :attr, 'APPROVED', false, true, false)
                    ON CONFLICT (id) DO NOTHING
                    """
                ),
                {
                    "id": str(resolved),
                    "slug": cached.get("slug") or str(resolved),
                    "title": cached.get("title") or "Dataset Recipe",
                    "local_names": json.dumps(cached.get("local_names") or []),
                    "lang": cached.get("language") or "en",
                    "region": cached.get("region"),
                    "summary": cached.get("summary") or "",
                    "ingredients": json.dumps(cached.get("ingredients") or []),
                    "method": cached.get("method"),
                    "media": json.dumps(cached.get("media_attachments") or {}),
                    "sid": _HF_SOURCE_ID,
                    "attr": cached.get("attribution") or "Hugging Face Dataset",
                },
            )
    return resolved

router = APIRouter(tags=["catalog"])

ELIGIBLE_WHERE = """
    ke.review_status = 'APPROVED'
    AND ke.is_restricted = false
    AND ke.is_current = true
    AND s.permission_status = 'permitted'
"""


class CorrectionRequest(BaseModel):
    suggested_field: str = Field(min_length=1, max_length=100)
    suggested_value: str = Field(min_length=1, max_length=2000)
    rationale: str = Field(min_length=1, max_length=2000)


@router.get("/foods")
async def list_foods(
    q: Optional[str] = Query(default=None),
    kind: Optional[str] = Query(default=None),
    region: Optional[str] = Query(default=None),
    season: Optional[str] = Query(default=None),
    food_group: Optional[str] = Query(default=None),
    community: Optional[str] = Query(default=None),
    nutrient: Optional[str] = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
) -> dict:
    settings = get_settings()
    if settings.huggingface_api_key and settings.huggingface_recipe_dataset:
        hf_items = await fetch_hf_catalog_recipes(limit=max(limit, 25), offset=offset, query=q, settings=settings)
        if region:
            rl = region.lower()
            hf_items = [item for item in hf_items if rl in (item.get("region") or "").lower()]
        if kind:
            hf_items = [item for item in hf_items if item.get("kind") == kind]
        if hf_items:
            ids = [item["id"] for item in hf_items]
            like_rows = (
                await db.execute(
                    text("SELECT entry_id::text, count(*) AS cnt FROM public.recipe_likes WHERE entry_id::text = ANY(:ids) GROUP BY entry_id"),
                    {"ids": ids},
                )
            ).mappings().all()
            like_map = {r["entry_id"]: r["cnt"] for r in like_rows}
            for item in hf_items:
                item["like_count"] = like_map.get(item["id"], 0)
            return {"items": hf_items, "total": len(hf_items), "limit": limit, "offset": offset}

    filters = [ELIGIBLE_WHERE]
    params: dict = {"limit": limit, "offset": offset}

    if kind:
        filters.append("ke.kind = :kind")
        params["kind"] = kind
    if region:
        filters.append("ke.region ILIKE :region")
        params["region"] = f"%{region}%"
    if season:
        filters.append("ke.season ILIKE :season")
        params["season"] = f"%{season}%"
    if food_group:
        filters.append("ke.food_group ILIKE :food_group")
        params["food_group"] = f"%{food_group}%"
    if community:
        filters.append("ke.community ILIKE :community")
        params["community"] = f"%{community}%"
    if q:
        filters.append(
            "(ke.title ILIKE :q OR ke.summary ILIKE :q OR ke.local_names::text ILIKE :q)"
        )
        params["q"] = f"%{q}%"
    if nutrient:
        filters.append(
            "EXISTS (SELECT 1 FROM public.food_nutrients fn WHERE fn.entry_id = ke.id AND fn.nutrient_name ILIKE :nutrient)"
        )
        params["nutrient"] = f"%{nutrient}%"

    where_sql = " AND ".join(filters)
    rows = (
        await db.execute(
            text(
                f"""
                SELECT ke.id, ke.slug, ke.title, ke.local_names, ke.language, ke.region,
                       ke.community, ke.season, ke.food_group, ke.food_form, ke.kind,
                       ke.summary, ke.preparation_context, ke.ingredients, ke.method, ke.media_attachments,
                       ke.attribution, ke.review_status,
                       ke.is_synthetic_demo, ke.version, s.name AS source_name,
                       s.citation AS source_citation, s.license AS source_license,
                       (SELECT count(*) FROM public.recipe_likes rl WHERE rl.entry_id = ke.id) AS like_count
                FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE {where_sql}
                ORDER BY ke.title ASC
                LIMIT :limit OFFSET :offset
                """
            ),
            params,
        )
    ).mappings().all()

    total = (
        await db.execute(
            text(
                f"""
                SELECT count(*)
                FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE {where_sql}
                """
            ),
            params,
        )
    ).scalar_one()

    items = [
        {**dict(r), "id": str(r["id"])}
        for r in rows
    ]
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/search")
async def search_catalog(
    q: str = Query(min_length=1, max_length=200),
    kind: Optional[str] = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return await list_foods(q=q, kind=kind, limit=limit, offset=0, db=db)


@router.get("/foods/{entry_id}")
async def get_food_detail(
    entry_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text(
                f"""
                SELECT ke.id, ke.slug, ke.title, ke.local_names, ke.language, ke.region,
                       ke.community, ke.season, ke.food_group, ke.food_form, ke.kind,
                       ke.summary, ke.preparation_context, ke.image_url, ke.image_permitted,
                       ke.attribution, ke.review_status, ke.is_synthetic_demo, ke.version,
                       s.id AS source_id, s.name AS source_name, s.citation AS source_citation,
                       s.url AS source_url, s.license AS source_license
                FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE ke.id = :eid AND {ELIGIBLE_WHERE}
                """
            ),
            {"eid": str(entry_id)},
        )
    ).mappings().first()

    if not row:
        raise AppError(status_code=404, code="ENTRY_NOT_FOUND", message="Food or knowledge entry not found.")

    nutrients = (
        await db.execute(
            text(
                """
                SELECT fn.nutrient_name, fn.amount, fn.unit, fn.measurement_basis, s.citation AS source_citation
                FROM public.food_nutrients fn
                JOIN public.sources s ON s.id = fn.source_id
                WHERE fn.entry_id = :eid
                ORDER BY fn.nutrient_name ASC
                """
            ),
            {"eid": str(entry_id)},
        )
    ).mappings().all()

    data = dict(row)
    data["id"] = str(data["id"])
    data["source_id"] = str(data["source_id"])
    if not data["image_permitted"]:
        data["image_url"] = None
    data["nutrients"] = [dict(n) for n in nutrients]
    return data


@router.get("/catalog/snapshot")
async def catalog_snapshot(
    since_version: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
) -> dict:
    max_ver = (
        await db.execute(
            text("SELECT COALESCE(MAX(version), 1) FROM public.knowledge_entries")
        )
    ).scalar_one()

    # If client is too old (>5 versions behind), require full refresh
    full_refresh_required = since_version == 0 or (max_ver - since_version) > 5

    if full_refresh_required:
        rows = (
            await db.execute(
                text(
                    f"""
                    SELECT ke.id, ke.slug, ke.title, ke.local_names, ke.language, ke.region,
                           ke.community, ke.season, ke.food_group, ke.food_form, ke.kind,
                           ke.summary, ke.preparation_context, ke.attribution, ke.review_status,
                           ke.is_synthetic_demo, ke.version
                    FROM public.knowledge_entries ke
                    JOIN public.sources s ON s.id = ke.source_id
                    WHERE {ELIGIBLE_WHERE}
                    ORDER BY ke.title ASC
                    """
                )
            )
        ).mappings().all()
        tombstones = []
    else:
        rows = (
            await db.execute(
                text(
                    f"""
                    SELECT ke.id, ke.slug, ke.title, ke.local_names, ke.language, ke.region,
                           ke.community, ke.season, ke.food_group, ke.food_form, ke.kind,
                           ke.summary, ke.preparation_context, ke.attribution, ke.review_status,
                           ke.is_synthetic_demo, ke.version
                    FROM public.knowledge_entries ke
                    JOIN public.sources s ON s.id = ke.source_id
                    WHERE {ELIGIBLE_WHERE} AND ke.version > :since_ver
                    """
                ),
                {"since_ver": since_version},
            )
        ).mappings().all()
        tombstones = [
            {**dict(t), "entry_id": str(t["entry_id"])}
            for t in (
                await db.execute(
                    text(
                        """
                        SELECT entry_id, version, reason, removed_at
                        FROM public.catalog_tombstones
                        WHERE version > :since_ver
                        """
                    ),
                    {"since_ver": since_version},
                )
            ).mappings().all()
        ]

    real_count = (
        await db.execute(
            text(
                f"""
                SELECT count(*) FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE {ELIGIBLE_WHERE} AND ke.is_synthetic_demo = false
                """
            )
        )
    ).scalar_one()

    demo_count = (
        await db.execute(
            text(
                f"""
                SELECT count(*) FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE {ELIGIBLE_WHERE} AND ke.is_synthetic_demo = true
                """
            )
        )
    ).scalar_one()

    return {
        "snapshot_version": max_ver,
        "full_refresh_required": full_refresh_required,
        "entries": [{**dict(r), "id": str(r["id"])} for r in rows],
        "tombstones": tombstones,
        "counts": {"real_sourced": real_count, "synthetic_demo": demo_count},
    }


@router.post("/foods/{entry_id}/corrections", status_code=201)
async def submit_correction(
    entry_id: uuid.UUID,
    payload: CorrectionRequest,
    user: Optional[AuthenticatedUser] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    exists = (
        await db.execute(
            text(
                f"""
                SELECT 1 FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE ke.id = :eid AND {ELIGIBLE_WHERE}
                """
            ),
            {"eid": str(entry_id)},
        )
    ).scalar_one_or_none()
    if not exists:
        raise AppError(status_code=404, code="ENTRY_NOT_FOUND", message="Food or knowledge entry not found.")

    cid = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.correction_suggestions
                (id, entry_id, submitter_id, suggested_field, suggested_value, rationale, status)
            VALUES
                (:id, :eid, :uid, :field, :val, :rationale, 'PENDING')
            """
        ),
        {
            "id": cid,
            "eid": str(entry_id),
            "uid": str(user.user_id) if user else None,
            "field": payload.suggested_field,
            "val": payload.suggested_value,
            "rationale": payload.rationale,
        },
    )
    await db.commit()
    return {"id": cid, "status": "PENDING"}


@router.post("/foods/{entry_id}/like")
async def toggle_like_recipe(
    entry_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    resolved_id = await _resolve_entry_uuid(db, entry_id)
    await db.execute(
        text("INSERT INTO public.profiles (id, display_name) VALUES (:uid, :name) ON CONFLICT (id) DO NOTHING"),
        {"uid": str(user.user_id), "name": user.email or "User"},
    )
    existing = (
        await db.execute(
            text("SELECT 1 FROM public.recipe_likes WHERE user_id = :uid AND entry_id = :eid"),
            {"uid": str(user.user_id), "eid": str(resolved_id)},
        )
    ).first()
    if existing:
        await db.execute(
            text("DELETE FROM public.recipe_likes WHERE user_id = :uid AND entry_id = :eid"),
            {"uid": str(user.user_id), "eid": str(resolved_id)},
        )
        liked = False
    else:
        await db.execute(
            text("INSERT INTO public.recipe_likes (user_id, entry_id) VALUES (:uid, :eid) ON CONFLICT DO NOTHING"),
            {"uid": str(user.user_id), "eid": str(resolved_id)},
        )
        liked = True
    await db.commit()
    count = (
        await db.execute(
            text("SELECT count(*) FROM public.recipe_likes WHERE entry_id = :eid"),
            {"eid": str(resolved_id)},
        )
    ).scalar_one()
    return {"entry_id": str(resolved_id), "liked": liked, "like_count": count}


@router.post("/foods/{entry_id}/save")
async def toggle_save_recipe(
    entry_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    resolved_id = await _resolve_entry_uuid(db, entry_id)
    await db.execute(
        text("INSERT INTO public.profiles (id, display_name) VALUES (:uid, :name) ON CONFLICT (id) DO NOTHING"),
        {"uid": str(user.user_id), "name": user.email or "User"},
    )
    existing = (
        await db.execute(
            text("SELECT 1 FROM public.saved_recipes WHERE user_id = :uid AND entry_id = :eid"),
            {"uid": str(user.user_id), "eid": str(resolved_id)},
        )
    ).first()
    if existing:
        await db.execute(
            text("DELETE FROM public.saved_recipes WHERE user_id = :uid AND entry_id = :eid"),
            {"uid": str(user.user_id), "eid": str(resolved_id)},
        )
        saved = False
    else:
        await db.execute(
            text("INSERT INTO public.saved_recipes (user_id, entry_id) VALUES (:uid, :eid) ON CONFLICT DO NOTHING"),
            {"uid": str(user.user_id), "eid": str(resolved_id)},
        )
        saved = True
    await db.commit()
    return {"entry_id": str(resolved_id), "saved": saved}


@router.get("/saved-recipes")
async def list_saved_recipes(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    rows = (
        await db.execute(
            text(
                f"""
                SELECT ke.id, ke.title, ke.local_names, ke.region, ke.language, ke.kind,
                       ke.summary, ke.ingredients, ke.method, ke.media_attachments, ke.attribution,
                       s.citation AS source_citation, sr.created_at AS saved_at
                FROM public.saved_recipes sr
                JOIN public.knowledge_entries ke ON ke.id = sr.entry_id
                JOIN public.sources s ON s.id = ke.source_id
                WHERE sr.user_id = :uid AND {ELIGIBLE_WHERE}
                ORDER BY sr.created_at DESC
                """
            ),
            {"uid": str(user.user_id)},
        )
    ).mappings().all()
    return {"items": [{**dict(r), "id": str(r["id"])} for r in rows]}


@router.get("/foods/{entry_id}/media/{media_kind}")
async def get_public_recipe_media(
    entry_id: uuid.UUID,
    media_kind: str,
    db: AsyncSession = Depends(get_db),
) -> Response:
    if media_kind not in ("image", "audio"):
        raise AppError(status_code=400, code="INVALID_MEDIA_KIND", message="Media kind must be image or audio.")
    row = (
        await db.execute(
            text(
                f"""
                SELECT ke.media_attachments
                FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE ke.id = :eid AND {ELIGIBLE_WHERE}
                """
            ),
            {"eid": str(entry_id)},
        )
    ).mappings().first()
    if not row:
        raise AppError(status_code=404, code="ENTRY_NOT_FOUND", message="Recipe not found.")
    media = row["media_attachments"] or {}
    obj_key = media.get(media_kind)
    if not obj_key:
        raise AppError(status_code=404, code="MEDIA_NOT_FOUND", message="No attached media of this type.")

    settings = get_settings()
    if not settings.supabase_service_role_key:
        raise AppError(status_code=404, code="MEDIA_NOT_FOUND", message="Media storage unavailable.")
    url = f"{settings.supabase_url.rstrip('/')}/storage/v1/object/{settings.supabase_storage_bucket_media}/{obj_key}"
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(
            url,
            headers={
                "Authorization": f"Bearer {settings.supabase_service_role_key}",
                "apikey": settings.supabase_service_role_key,
            },
        )
    if resp.status_code >= 400:
        raise AppError(status_code=404, code="MEDIA_NOT_FOUND", message="Media object not found in storage.")
    return Response(content=resp.content, media_type=resp.headers.get("content-type", "application/octet-stream"))
