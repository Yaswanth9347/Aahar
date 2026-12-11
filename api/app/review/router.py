import json
from typing import Any, List, Optional
import uuid

from fastapi import APIRouter, Depends, File, Header, Response, UploadFile
import httpx
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.logger import record_audit_event
from app.auth.deps import AuthenticatedUser, get_current_user, require_roles
from app.catalog.elr1000_importer import index_entry_chunks
from app.core.config import get_settings
from app.core.errors import AppError
from app.db.session import get_db

router = APIRouter(tags=["community_and_admin"])


class ContributeRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    local_names: List[str] = Field(default_factory=list)
    language: str = Field(default="en", max_length=64)
    region: Optional[str] = Field(default=None, max_length=120)
    community: Optional[str] = Field(default=None, max_length=120)
    season: Optional[str] = Field(default=None, max_length=120)
    kind: str = Field(pattern="^(food_composition|recipe|cultural_practice)$")
    description: str = Field(min_length=1, max_length=5000)
    ingredients: List[str] = Field(default_factory=list)
    method: Optional[str] = Field(default=None, max_length=4000)
    preparation: Optional[str] = Field(default=None, max_length=3000)
    media_object_key: Optional[str] = Field(default=None, max_length=300)
    voice_object_key: Optional[str] = Field(default=None, max_length=300)
    is_facilitated: bool = False
    knowledge_holder_name: Optional[str] = Field(default=None, max_length=160)
    attribution_choice: str = Field(pattern="^(individual|community|anonymous)$")
    informed_consent: bool


class ReviewDecisionRequest(BaseModel):
    contribution_id: uuid.UUID
    decision: str = Field(pattern="^(APPROVED|REJECTED|CHANGES_REQUESTED|RESTRICTED)$")
    notes: Optional[str] = Field(default=None, max_length=2000)
    tags: List[str] = Field(default_factory=list)
    credit_amount: int = Field(default=10, ge=1, le=100)


class RuleUpdateRequest(BaseModel):
    version_tag: str = Field(min_length=3, max_length=64)
    is_demo_only: bool = True
    rules_payload: dict[str, Any]
    escalation_texts: dict[str, str]


class RoutingUpdateRequest(BaseModel):
    english_route: List[str] = Field(min_length=1)
    indic_route: List[str] = Field(min_length=1)


class RoleAssignRequest(BaseModel):
    target_user_id: uuid.UUID
    role: str = Field(pattern="^(contributor|reviewer|admin)$")
    action: str = Field(default="grant", pattern="^(grant|revoke)$")


async def _ensure_community_source(db: AsyncSession) -> str:
    sid = "11111111-1111-1111-1111-111111111199"
    await db.execute(
        text(
            """
            INSERT INTO public.sources
                (id, name, citation, provenance, license, permission_status, permission_evidence, attribution, is_synthetic_demo)
            VALUES
                (:id, 'Ahara Community Contributions', 'Community-submitted knowledge with informed consent',
                 'Verified community submission', 'CC-BY-4.0', 'permitted', 'Contributor informed consent', 'Community Contributors', false)
            ON CONFLICT (id) DO NOTHING
            """
        ),
        {"id": sid},
    )
    return sid


@router.post("/contribute", status_code=201)
async def create_contribution(
    payload: ContributeRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if not payload.informed_consent:
        raise AppError(
            status_code=400,
            code="CONSENT_REQUIRED",
            message="Informed consent is required before submitting community knowledge.",
        )
    if payload.is_facilitated and not payload.knowledge_holder_name:
        raise AppError(
            status_code=400,
            code="KNOWLEDGE_HOLDER_REQUIRED",
            message="Facilitated submissions must name the knowledge holder.",
        )

    await db.execute(
        text(
            "INSERT INTO public.profiles (id, display_name) VALUES (:uid, :name) ON CONFLICT (id) DO NOTHING"
        ),
        {"uid": str(user.user_id), "name": user.email or "Contributor"},
    )

    consent_id = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.consents (id, owner_id, scope, granted, policy_version)
            VALUES (:id, :oid, 'contribution_submission', true, '1.0')
            """
        ),
        {"id": consent_id, "oid": str(user.user_id)},
    )

    cid = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.contributions
                (id, submitter_id, knowledge_holder_name, is_facilitated, attribution_choice, consent_id,
                 title, local_names, language, region, community, season, kind, description,
                 ingredients, method, preparation, media_object_key, voice_object_key, status)
            VALUES
                (:id, :sid, :khname, :fac, :attr, :cons, :title, CAST(:lnames AS jsonb), :lang,
                 :reg, :comm, :seas, :kind, :desc, CAST(:ing AS jsonb), :meth, :prep, :mkey, :vkey, 'PENDING')
            """
        ),
        {
            "id": cid,
            "sid": str(user.user_id),
            "khname": payload.knowledge_holder_name,
            "fac": payload.is_facilitated,
            "attr": payload.attribution_choice,
            "cons": consent_id,
            "title": payload.title,
            "lnames": json.dumps(payload.local_names),
            "lang": payload.language,
            "reg": payload.region,
            "comm": payload.community,
            "seas": payload.season,
            "kind": payload.kind,
            "desc": payload.description,
            "ing": json.dumps(payload.ingredients),
            "meth": payload.method,
            "prep": payload.preparation or payload.method,
            "mkey": payload.media_object_key,
            "vkey": payload.voice_object_key,
        },
    )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="contribution_submitted",
        resource_type="contribution",
        resource_id=cid,
        outcome="pending",
    )
    await db.commit()
    return {"id": cid, "status": "PENDING"}


@router.get("/contribute")
async def list_my_contributions(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    contribs = (
        await db.execute(
            text(
                """
                SELECT id, title, kind, status, is_restricted, reviewer_notes, published_entry_id, created_at
                FROM public.contributions
                WHERE submitter_id = :uid
                ORDER BY created_at DESC
                """
            ),
            {"uid": str(user.user_id)},
        )
    ).mappings().all()

    ledger = (
        await db.execute(
            text(
                """
                SELECT id, contribution_id, credit_amount, is_simulated, note, created_at
                FROM public.benefit_ledger
                WHERE contributor_id = :uid
                ORDER BY created_at DESC
                """
            ),
            {"uid": str(user.user_id)},
        )
    ).mappings().all()

    return {
        "contributions": [
            {**dict(c), "id": str(c["id"]), "published_entry_id": str(c["published_entry_id"]) if c["published_entry_id"] else None}
            for c in contribs
        ],
        "benefit_ledger": [
            {**dict(l), "id": str(l["id"]), "contribution_id": str(l["contribution_id"])}
            for l in ledger
        ],
        "ledger_disclaimer": "SIMULATED CREDITS ONLY: No real monetary payouts or payment integrations.",
    }


@router.get("/contribute/{contribution_id}")
async def get_contribution(
    contribution_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text("SELECT * FROM public.contributions WHERE id = :cid"),
            {"cid": str(contribution_id)},
        )
    ).mappings().first()
    if not row:
        raise AppError(status_code=404, code="CONTRIBUTION_NOT_FOUND", message="Contribution not found.")

    if str(row["submitter_id"]) != str(user.user_id) and not user.has_any_role("reviewer", "admin"):
        raise AppError(status_code=404, code="CONTRIBUTION_NOT_FOUND", message="Contribution not found.")

    data = dict(row)
    data["id"] = str(data["id"])
    data["submitter_id"] = str(data["submitter_id"])
    data["consent_id"] = str(data["consent_id"])
    if data.get("published_entry_id"):
        data["published_entry_id"] = str(data["published_entry_id"])
    return data


@router.post("/contribute/{contribution_id}/withdraw")
async def withdraw_contribution(
    contribution_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text("SELECT id, submitter_id, published_entry_id, status FROM public.contributions WHERE id = :cid"),
            {"cid": str(contribution_id)},
        )
    ).mappings().first()
    if not row or str(row["submitter_id"]) != str(user.user_id):
        raise AppError(status_code=404, code="CONTRIBUTION_NOT_FOUND", message="Contribution not found.")

    await db.execute(
        text(
            """
            UPDATE public.contributions
            SET status = 'WITHDRAWN', withdrawn_at = timezone('utc', now()), updated_at = timezone('utc', now())
            WHERE id = :cid
            """
        ),
        {"cid": str(contribution_id)},
    )

    if row["published_entry_id"]:
        eid = str(row["published_entry_id"])
        ke = (
            await db.execute(
                text("SELECT version FROM public.knowledge_entries WHERE id = :eid"),
                {"eid": eid},
            )
        ).first()
        ver = (ke[0] + 1) if ke else 2
        await db.execute(
            text(
                """
                UPDATE public.knowledge_entries
                SET review_status = 'WITHDRAWN', is_current = false, version = :ver,
                    withdrawn_at = timezone('utc', now()), updated_at = timezone('utc', now())
                WHERE id = :eid
                """
            ),
            {"eid": eid, "ver": ver},
        )
        await db.execute(
            text("DELETE FROM public.knowledge_chunks WHERE entry_id = :eid"),
            {"eid": eid},
        )
        await db.execute(
            text(
                """
                INSERT INTO public.catalog_tombstones (id, entry_id, version, reason)
                VALUES (:id, :eid, :ver, 'contributor_withdrawn')
                """
            ),
            {"id": str(uuid.uuid4()), "eid": eid, "ver": ver},
        )
        await db.execute(
            text(
                """
                INSERT INTO public.outbox (id, event_type, aggregate_id, payload)
                VALUES (:id, 'catalog_withdraw', :eid, CAST(:payload AS jsonb))
                """
            ),
            {"id": str(uuid.uuid4()), "eid": eid, "payload": json.dumps({"version": ver})},
        )

    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="contribution_withdrawn",
        resource_type="contribution",
        resource_id=str(contribution_id),
        outcome="withdrawn",
    )
    await db.commit()
    return {"id": str(contribution_id), "status": "WITHDRAWN"}


@router.get("/admin/review")
async def get_review_queue(
    user: AuthenticatedUser = Depends(require_roles("reviewer", "admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    pending = (
        await db.execute(
            text(
                """
                SELECT id, submitter_id, title, local_names, language, region, community, season,
                       kind, description, ingredients, method, preparation, attribution_choice,
                       knowledge_holder_name, media_object_key, voice_object_key, status, created_at
                FROM public.contributions
                WHERE status IN ('PENDING', 'CHANGES_REQUESTED')
                ORDER BY created_at ASC
                """
            )
        )
    ).mappings().all()

    corrections = (
        await db.execute(
            text(
                """
                SELECT id, entry_id, suggested_field, suggested_value, rationale, status, created_at
                FROM public.correction_suggestions
                WHERE status = 'PENDING'
                ORDER BY created_at ASC
                """
            )
        )
    ).mappings().all()

    return {
        "contributions": [{**dict(p), "id": str(p["id"]), "submitter_id": str(p["submitter_id"])} for p in pending],
        "corrections": [{**dict(c), "id": str(c["id"]), "entry_id": str(c["entry_id"])} for c in corrections],
    }


@router.post("/admin/review")
async def decide_review(
    payload: ReviewDecisionRequest,
    user: AuthenticatedUser = Depends(require_roles("reviewer", "admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    contrib = (
        await db.execute(
            text("SELECT * FROM public.contributions WHERE id = :cid"),
            {"cid": str(payload.contribution_id)},
        )
    ).mappings().first()
    if not contrib:
        raise AppError(status_code=404, code="CONTRIBUTION_NOT_FOUND", message="Contribution not found.")

    if str(contrib["submitter_id"]) == str(user.user_id):
        raise AppError(
            status_code=403,
            code="SELF_REVIEW_FORBIDDEN",
            message="Contributors cannot approve or review their own submission.",
        )

    if contrib["status"] == "WITHDRAWN":
        raise AppError(status_code=409, code="ALREADY_WITHDRAWN", message="Cannot review a withdrawn contribution.")

    await db.execute(
        text(
            """
            INSERT INTO public.review_decisions (id, contribution_id, reviewer_id, decision, notes)
            VALUES (:id, :cid, :rid, :dec, :notes)
            """
        ),
        {
            "id": str(uuid.uuid4()),
            "cid": str(payload.contribution_id),
            "rid": str(user.user_id),
            "dec": payload.decision,
            "notes": payload.notes,
        },
    )

    published_entry_id = contrib["published_entry_id"]
    if payload.decision == "APPROVED":
        source_id = await _ensure_community_source(db)
        attr_text = (
            "Anonymous Community Contributor"
            if contrib["attribution_choice"] == "anonymous"
            else (contrib["knowledge_holder_name"] or contrib["community"] or "Community Contributor")
        )

        if not published_entry_id:
            published_entry_id = str(uuid.uuid4())
            slug = f"contrib-{published_entry_id[:8]}"
            await db.execute(
                text(
                    """
                    INSERT INTO public.knowledge_entries
                        (id, slug, title, local_names, language, region, community, season, kind,
                         summary, preparation_context, ingredients, method, media_attachments,
                         source_id, attribution, review_status,
                         is_restricted, is_current, is_synthetic_demo, version, created_by)
                    VALUES
                        (:id, :slug, :title, CAST(:lnames AS jsonb), :lang, :reg, :comm, :seas, :kind,
                         :desc, :prep, CAST(:ing AS jsonb), :meth, CAST(:media AS jsonb),
                         :sid, :attr, 'APPROVED', false, true, false, 1, :cby)
                    """
                ),
                {
                    "id": published_entry_id,
                    "slug": slug,
                    "title": contrib["title"],
                    "lnames": json.dumps(contrib["local_names"]),
                    "lang": contrib["language"],
                    "reg": contrib["region"],
                    "comm": contrib["community"],
                    "seas": contrib["season"],
                    "kind": contrib["kind"],
                    "desc": contrib["description"],
                    "prep": contrib["preparation"],
                    "ing": json.dumps(contrib.get("ingredients") or []),
                    "meth": contrib.get("method") or contrib["preparation"],
                    "media": json.dumps({
                        k: v for k, v in {
                            "image": contrib.get("media_object_key"),
                            "audio": contrib.get("voice_object_key"),
                        }.items() if v
                    }),
                    "sid": source_id,
                    "attr": attr_text,
                    "cby": str(contrib["submitter_id"]),
                },
            )
            full_txt = (
                f"{contrib['title']} ({', '.join(contrib['local_names'] or [])}) | "
                f"Region: {contrib['region']} | Language: {contrib['language']} | {contrib['description']} | "
                f"Ingredients: {', '.join(contrib.get('ingredients') or [])} | Method: {contrib.get('method') or ''}"
            )
            await index_entry_chunks(db, published_entry_id, 1, full_txt)

        # Unique credit constraint prevents duplicate credits on retries!
        await db.execute(
            text(
                """
                INSERT INTO public.benefit_ledger (id, contributor_id, contribution_id, credit_amount, is_simulated)
                VALUES (:id, :uid, :cid, :amt, true)
                ON CONFLICT (contribution_id) DO NOTHING
                """
            ),
            {
                "id": str(uuid.uuid4()),
                "uid": str(contrib["submitter_id"]),
                "cid": str(payload.contribution_id),
                "amt": payload.credit_amount,
            },
        )
        await db.execute(
            text(
                """
                INSERT INTO public.outbox (id, event_type, aggregate_id, payload)
                VALUES (:id, 'catalog_index', :eid, CAST(:payload AS jsonb))
                """
            ),
            {
                "id": str(uuid.uuid4()),
                "eid": str(published_entry_id),
                "payload": json.dumps({"contribution_id": str(payload.contribution_id)}),
            },
        )
        await db.execute(
            text(
                """
                UPDATE public.contributions
                SET status = 'APPROVED', published_entry_id = :eid, reviewer_notes = :notes, updated_at = timezone('utc', now())
                WHERE id = :cid
                """
            ),
            {"eid": str(published_entry_id), "notes": payload.notes, "cid": str(payload.contribution_id)},
        )
    elif payload.decision == "RESTRICTED":
        await db.execute(
            text(
                """
                UPDATE public.contributions
                SET status = 'REJECTED', is_restricted = true, reviewer_notes = :notes, updated_at = timezone('utc', now())
                WHERE id = :cid
                """
            ),
            {"notes": payload.notes, "cid": str(payload.contribution_id)},
        )
    else:
        await db.execute(
            text(
                """
                UPDATE public.contributions
                SET status = :st, reviewer_notes = :notes, updated_at = timezone('utc', now())
                WHERE id = :cid
                """
            ),
            {"st": payload.decision, "notes": payload.notes, "cid": str(payload.contribution_id)},
        )

    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="contribution_reviewed",
        resource_type="contribution",
        resource_id=str(payload.contribution_id),
        outcome=payload.decision.lower(),
    )
    await db.commit()
    return {
        "contribution_id": str(payload.contribution_id),
        "decision": payload.decision,
        "published_entry_id": str(published_entry_id) if published_entry_id else None,
    }


@router.get("/admin/audit")
async def get_audit_logs(
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    rows = (
        await db.execute(
            text(
                """
                SELECT id, actor_id, action, resource_type, resource_id, outcome, metadata, created_at
                FROM public.audit_events
                ORDER BY created_at DESC LIMIT 100
                """
            )
        )
    ).mappings().all()
    return {"events": [{**dict(r), "id": str(r["id"]), "actor_id": str(r["actor_id"]) if r["actor_id"] else None} for r in rows]}


@router.put("/admin/rules")
async def update_rules(
    payload: RuleUpdateRequest,
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    await db.execute(text("UPDATE public.rule_versions SET is_active = false"))
    rid = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.rule_versions
                (id, version_tag, is_demo_only, clinical_approval_status, rules_payload, escalation_texts, is_active, created_by)
            VALUES
                (:id, :tag, :demo, 'UNAPPROVED_ADMIN_EDITED', CAST(:rules AS jsonb), CAST(:esc AS jsonb), true, :cby)
            """
        ),
        {
            "id": rid,
            "tag": payload.version_tag,
            "demo": payload.is_demo_only,
            "rules": json.dumps(payload.rules_payload),
            "esc": json.dumps(payload.escalation_texts),
            "cby": str(user.user_id),
        },
    )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="rules_updated",
        resource_type="rule_version",
        resource_id=rid,
        outcome="active",
        metadata={"version_tag": payload.version_tag, "clinical_approval": "UNAPPROVED_ADMIN_EDITED"},
    )
    await db.commit()
    return {"id": rid, "version_tag": payload.version_tag, "clinical_approval_status": "UNAPPROVED_ADMIN_EDITED"}


@router.put("/admin/routing")
async def update_routing(
    payload: RoutingUpdateRequest,
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    cur = (await db.execute(text("SELECT COALESCE(MAX(version), 0) FROM public.routing_configs"))).scalar_one()
    new_ver = cur + 1
    await db.execute(text("UPDATE public.routing_configs SET is_active = false"))
    rid = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.routing_configs (id, version, english_route, indic_route, is_active, updated_by)
            VALUES (:id, :ver, CAST(:en AS jsonb), CAST(:hi AS jsonb), true, :uby)
            """
        ),
        {
            "id": rid,
            "ver": new_ver,
            "en": json.dumps(payload.english_route),
            "hi": json.dumps(payload.indic_route),
            "uby": str(user.user_id),
        },
    )
    await db.commit()
    return {"version": new_ver, "english_route": payload.english_route, "indic_route": payload.indic_route}


@router.post("/admin/roles")
async def manage_role(
    payload: RoleAssignRequest,
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if payload.action == "grant":
        await db.execute(
            text(
                """
                INSERT INTO public.trusted_roles (id, user_id, role, granted_by, revoked_at)
                VALUES (:id, :uid, CAST(:role AS app_role), :gby, NULL)
                ON CONFLICT (user_id, role) DO UPDATE SET revoked_at = NULL, granted_by = EXCLUDED.granted_by
                """
            ),
            {"id": str(uuid.uuid4()), "uid": str(payload.target_user_id), "role": payload.role, "gby": str(user.user_id)},
        )
    else:
        await db.execute(
            text(
                """
                UPDATE public.trusted_roles
                SET revoked_at = timezone('utc', now())
                WHERE user_id = :uid AND role = CAST(:role AS app_role)
                """
            ),
            {"uid": str(payload.target_user_id), "role": payload.role},
        )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action=f"role_{payload.action}",
        resource_type="trusted_role",
        resource_id=str(payload.target_user_id),
        outcome=payload.role,
    )
    await db.commit()
    return {"user_id": str(payload.target_user_id), "role": payload.role, "action": payload.action}


@router.post("/contribute/media", status_code=201)
async def upload_contribution_media(
    file: UploadFile = File(...),
    media_kind: str = "audio",
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict:
    settings = get_settings()
    data = await file.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes or not data:
        raise AppError(status_code=400, code="INVALID_MEDIA_SIZE", message="Media must be non-empty and <= 10 MB.")

    ct = file.content_type or "application/octet-stream"
    ext = "webm" if "webm" in ct else ("wav" if "wav" in ct else ("mp3" if "mpeg" in ct else ("png" if "png" in ct else "jpg")))
    object_key = f"{user.user_id}/{media_kind}-{uuid.uuid4()}.{ext}"

    if settings.supabase_service_role_key:
        async with httpx.AsyncClient(timeout=20.0) as client:
            await client.post(
                f"{settings.supabase_url.rstrip('/')}/storage/v1/object/{settings.supabase_storage_bucket_media}/{object_key}",
                headers={
                    "Authorization": f"Bearer {settings.supabase_service_role_key}",
                    "apikey": settings.supabase_service_role_key,
                    "Content-Type": ct,
                },
                content=data,
            )

    return {"object_key": object_key, "media_kind": media_kind, "bytes": len(data)}


@router.delete("/admin/recipes/{entry_id}")
async def admin_delete_recipe(
    entry_id: uuid.UUID,
    reason: str = "Removed by administrator",
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text("SELECT id, title, version FROM public.knowledge_entries WHERE id = :eid AND is_current = true"),
            {"eid": str(entry_id)},
        )
    ).mappings().first()
    if not row:
        raise AppError(status_code=404, code="ENTRY_NOT_FOUND", message="Recipe not found or already deleted.")

    new_ver = row["version"] + 1
    await db.execute(
        text(
            """
            UPDATE public.knowledge_entries
            SET review_status = 'WITHDRAWN', is_current = false, version = :ver,
                withdrawn_at = timezone('utc', now()), updated_at = timezone('utc', now())
            WHERE id = :eid
            """
        ),
        {"eid": str(entry_id), "ver": new_ver},
    )
    # Remove from RAG vector index immediately
    await db.execute(
        text("DELETE FROM public.knowledge_chunks WHERE entry_id = :eid"),
        {"eid": str(entry_id)},
    )
    await db.execute(
        text(
            """
            INSERT INTO public.catalog_tombstones (id, entry_id, version, reason)
            VALUES (:id, :eid, :ver, :reason)
            """
        ),
        {"id": str(uuid.uuid4()), "eid": str(entry_id), "ver": new_ver, "reason": reason},
    )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="recipe_deleted",
        resource_type="knowledge_entry",
        resource_id=str(entry_id),
        outcome="deleted",
        metadata={"title": row["title"], "reason": reason},
    )
    await db.commit()
    return {"entry_id": str(entry_id), "status": "DELETED", "removed_from_rag": True}


@router.get("/admin/role-requests")
async def list_role_requests(
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    rows = (
        await db.execute(
            text(
                """
                SELECT rr.id, rr.user_id, rr.requested_role::text, rr.status, rr.created_at, p.display_name
                FROM public.role_requests rr
                JOIN public.profiles p ON p.id = rr.user_id
                WHERE rr.status = 'PENDING'
                ORDER BY rr.created_at ASC
                """
            )
        )
    ).mappings().all()
    return {"requests": [{**dict(r), "id": str(r["id"]), "user_id": str(r["user_id"])} for r in rows]}


@router.post("/admin/role-requests/{request_id}")
async def decide_role_request(
    request_id: uuid.UUID,
    decision: str = "APPROVED",
    user: AuthenticatedUser = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if decision not in ("APPROVED", "REJECTED"):
        raise AppError(status_code=400, code="INVALID_DECISION", message="Decision must be APPROVED or REJECTED.")
    req = (
        await db.execute(
            text("SELECT id, user_id, requested_role::text FROM public.role_requests WHERE id = :id"),
            {"id": str(request_id)},
        )
    ).mappings().first()
    if not req:
        raise AppError(status_code=404, code="REQUEST_NOT_FOUND", message="Role request not found.")

    await db.execute(
        text(
            "UPDATE public.role_requests SET status = :st, reviewed_by = :rby, updated_at = timezone('utc', now()) WHERE id = :id"
        ),
        {"st": decision, "rby": str(user.user_id), "id": str(request_id)},
    )
    if decision == "APPROVED":
        await db.execute(
            text(
                """
                INSERT INTO public.trusted_roles (id, user_id, role, granted_by, revoked_at)
                VALUES (:id, :uid, CAST(:role AS app_role), :gby, NULL)
                ON CONFLICT (user_id, role) DO UPDATE SET revoked_at = NULL, granted_by = EXCLUDED.granted_by
                """
            ),
            {"id": str(uuid.uuid4()), "uid": str(req["user_id"]), "role": req["requested_role"], "gby": str(user.user_id)},
        )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="role_request_decided",
        resource_type="role_request",
        resource_id=str(request_id),
        outcome=decision.lower(),
    )
    await db.commit()
    return {"request_id": str(request_id), "status": decision}


@router.get("/admin/media")
async def get_admin_media(
    key: str,
    user: AuthenticatedUser = Depends(require_roles("reviewer", "admin")),
) -> Response:
    settings = get_settings()
    if not settings.supabase_service_role_key or ".." in key or key.startswith("/"):
        raise AppError(status_code=400, code="INVALID_MEDIA_KEY", message="Invalid media key.")

    url = f"{settings.supabase_url.rstrip('/')}/storage/v1/object/{settings.supabase_storage_bucket_media}/{key}"
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(
            url,
            headers={
                "Authorization": f"Bearer {settings.supabase_service_role_key}",
                "apikey": settings.supabase_service_role_key,
            },
        )
    if resp.status_code >= 400:
        raise AppError(status_code=404, code="MEDIA_NOT_FOUND", message="Attached media file not found.")
    ct = resp.headers.get("content-type", "application/octet-stream")
    return Response(content=resp.content, media_type=ct)
