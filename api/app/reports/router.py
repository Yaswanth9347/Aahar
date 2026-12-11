import base64
from datetime import datetime, timedelta, timezone
import io
import json
import math
from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, Header, UploadFile
import httpx
from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.logger import record_audit_event
from app.auth.deps import AuthenticatedUser, get_current_user
from app.core.config import get_settings
from app.core.errors import AppError
from app.db.session import get_db
from app.jobs.runner import check_report_job_preconditions, enqueue_idempotent_job
from app.providers.adapters import build_report_route, generate_with_fallback
from app.providers.base import ProviderConfigError, ProviderUnavailableError
from app.providers.hf_datasets import fetch_hf_recipes_for_findings
from app.reports.rules import evaluate_markers, load_rule_bundle
from app.reports.upload import read_and_validate_upload

router = APIRouter(tags=["reports"])


class MarkerInput(BaseModel):
    marker_name: str = Field(min_length=1, max_length=120)
    raw_value: str = Field(min_length=1, max_length=100)
    comparator: str = Field(default="=", max_length=10)
    numeric_value: Optional[float] = None
    unit: Optional[str] = Field(default=None, max_length=40)
    report_ref_low: Optional[float] = None
    report_ref_high: Optional[float] = None
    report_ref_text: Optional[str] = Field(default=None, max_length=200)


class ManualReportRequest(BaseModel):
    processing_consent: bool
    save_history_consent: bool = False
    policy_version: str = Field(default="1.0", max_length=32)
    markers: List[MarkerInput] = Field(min_length=1, max_length=50)


class VerifyReportRequest(BaseModel):
    expected_revision: int = Field(ge=1)
    markers: Optional[List[MarkerInput]] = None
    confirm_verified: bool = True


class InterpretReportRequest(BaseModel):
    report_id: uuid.UUID
    verified_revision: int = Field(ge=1)
    include_ai_explanation: bool = True


class DeleteReportRequest(BaseModel):
    report_id: uuid.UUID


async def _ensure_profile(db: AsyncSession, user: AuthenticatedUser) -> None:
    await db.execute(
        text(
            """
            INSERT INTO public.profiles (id, display_name)
            VALUES (:uid, :name)
            ON CONFLICT (id) DO NOTHING
            """
        ),
        {"uid": str(user.user_id), "name": user.email or "User"},
    )


async def _ensure_active_demo_rule_version(db: AsyncSession) -> str:
    row = (
        await db.execute(
            text("SELECT id FROM public.rule_versions WHERE is_active = true LIMIT 1")
        )
    ).first()
    if row:
        return str(row[0])

    bundle = load_rule_bundle()
    rid = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.rule_versions
                (id, version_tag, is_demo_only, clinical_approval_status, rules_payload, escalation_texts, is_active)
            VALUES
                (:id, :tag, :demo, :status, CAST(:rules AS jsonb), CAST(:esc AS jsonb), true)
            ON CONFLICT (version_tag) DO UPDATE SET is_active = true
            """
        ),
        {
            "id": rid,
            "tag": bundle["version_tag"],
            "demo": bundle.get("is_demo_only", True),
            "status": bundle.get("clinical_approval_status", "UNAPPROVED_DEMO_ONLY"),
            "rules": json.dumps(bundle["markers"]),
            "esc": json.dumps(bundle["escalation_texts"]),
        },
    )
    row2 = (
        await db.execute(
            text("SELECT id FROM public.rule_versions WHERE version_tag = :tag"),
            {"tag": bundle["version_tag"]},
        )
    ).first()
    return str(row2[0])


def _sanitize_finite(val: Optional[float]) -> Optional[float]:
    if val is None or not math.isfinite(val):
        return None
    return float(val)


@router.post("/report/manual", status_code=201)
async def create_manual_report(
    payload: ManualReportRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if not payload.processing_consent:
        raise AppError(
            status_code=400,
            code="CONSENT_REQUIRED",
            message="Processing consent is required before submitting report values.",
        )

    settings = get_settings()
    await _ensure_profile(db, user)

    proc_consent_id = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.consents (id, owner_id, scope, granted, policy_version)
            VALUES (:id, :oid, 'report_processing', true, :pver)
            """
        ),
        {"id": proc_consent_id, "oid": str(user.user_id), "pver": payload.policy_version},
    )

    save_consent_id = None
    expires_at = datetime.now(timezone.utc) + timedelta(hours=settings.temp_report_retention_hours)
    if payload.save_history_consent:
        save_consent_id = str(uuid.uuid4())
        expires_at = None
        await db.execute(
            text(
                """
                INSERT INTO public.consents (id, owner_id, scope, granted, policy_version)
                VALUES (:id, :oid, 'report_saved_history', true, :pver)
                """
            ),
            {"id": save_consent_id, "oid": str(user.user_id), "pver": payload.policy_version},
        )

    report_id = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.reports
                (id, owner_id, status, source_type, processing_consent_id, save_history_consent_id, revision, expires_at)
            VALUES
                (:id, :oid, 'NEEDS_VERIFICATION', 'manual', :pcid, :scid, 1, :exp)
            """
        ),
        {
            "id": report_id,
            "oid": str(user.user_id),
            "pcid": proc_consent_id,
            "scid": save_consent_id,
            "exp": expires_at,
        },
    )

    for m in payload.markers:
        await db.execute(
            text(
                """
                INSERT INTO public.report_markers
                    (id, report_id, owner_id, revision, marker_name, raw_value, comparator, numeric_value,
                     unit, report_ref_low, report_ref_high, report_ref_text, user_verified)
                VALUES
                    (:id, :rid, :oid, 1, :name, :raw, :comp, :num, :unit, :rlow, :rhigh, :rtxt, false)
                """
            ),
            {
                "id": str(uuid.uuid4()),
                "rid": report_id,
                "oid": str(user.user_id),
                "name": m.marker_name,
                "raw": m.raw_value,
                "comp": m.comparator,
                "num": _sanitize_finite(m.numeric_value),
                "unit": m.unit,
                "rlow": _sanitize_finite(m.report_ref_low),
                "rhigh": _sanitize_finite(m.report_ref_high),
                "rtxt": m.report_ref_text,
            },
        )

    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="report_manual_created",
        resource_type="report",
        resource_id=report_id,
        outcome="success",
        metadata={"save_history": payload.save_history_consent},
    )
    await db.commit()
    return {
        "report_id": report_id,
        "status": "NEEDS_VERIFICATION",
        "revision": 1,
        "expires_at": expires_at.isoformat() if expires_at else None,
    }


@router.post("/report/extract", status_code=202)
async def upload_and_extract_report(
    file: UploadFile = File(...),
    processing_consent: bool = Form(...),
    save_history_consent: bool = Form(False),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if not processing_consent:
        raise AppError(status_code=400, code="CONSENT_REQUIRED", message="Processing consent is required.")

    data, detected_mime = await read_and_validate_upload(file)
    settings = get_settings()
    await _ensure_profile(db, user)

    proc_consent_id = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.consents (id, owner_id, scope, granted, policy_version)
            VALUES (:id, :oid, 'report_processing', true, '1.0')
            """
        ),
        {"id": proc_consent_id, "oid": str(user.user_id)},
    )

    report_id = str(uuid.uuid4())
    ext = {"image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf"}[detected_mime]
    object_key = f"{user.user_id}/{report_id}/source.{ext}"
    expires_at = None if save_history_consent else datetime.now(timezone.utc) + timedelta(hours=settings.temp_report_retention_hours)

    await db.execute(
        text(
            """
            INSERT INTO public.reports
                (id, owner_id, status, source_type, storage_object_key, processing_consent_id, revision, expires_at)
            VALUES
                (:id, :oid, 'EXTRACTING', 'upload', :okey, :pcid, 1, :exp)
            """
        ),
        {
            "id": report_id,
            "oid": str(user.user_id),
            "okey": object_key,
            "pcid": proc_consent_id,
            "exp": expires_at,
        },
    )

    job_id, _ = await enqueue_idempotent_job(
        db,
        owner_id=user.user_id,
        job_type="report_extract",
        target_id=report_id,
        expected_revision=1,
        idempotency_key=idempotency_key,
        payload={"report_id": report_id, "mime": detected_mime, "size": len(data)},
    )

    extracted_markers = []
    if settings.gemini_api_key:
        try:
            prompt = (
                "Extract lab test markers from this health report as a JSON array of objects. "
                "Each object must have: marker_name (string), raw_value (string), comparator ('=' or '<' or '>'), "
                "numeric_value (number or null), unit (string or null). Return ONLY valid JSON array, no markdown."
            )
            parts: list[dict] = [{"text": prompt}]
            if detected_mime == "application/pdf":
                reader = PdfReader(io.BytesIO(data))
                pdf_text = "\n".join(page.extract_text() or "" for page in reader.pages)[:8000]
                parts.append({"text": f"Report text:\n{pdf_text}"})
            else:
                parts.append({"inlineData": {"mimeType": detected_mime, "data": base64.b64encode(data).decode("ascii")}})

            url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_chat_model}:generateContent"
            async with httpx.AsyncClient(timeout=settings.provider_timeout_seconds) as client:
                resp = await client.post(
                    url,
                    params={"key": settings.gemini_api_key},
                    json={"contents": [{"role": "user", "parts": parts}], "generationConfig": {"temperature": 0.1}},
                )
            if resp.status_code == 200:
                raw_txt = resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
                if raw_txt.startswith("```"):
                    raw_txt = raw_txt.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
                parsed = json.loads(raw_txt)
                if isinstance(parsed, list):
                    for item in parsed[:30]:
                        m_name = str(item.get("marker_name", "")).strip()
                        if not m_name:
                            continue
                        num_val = item.get("numeric_value")
                        num_clean = float(num_val) if isinstance(num_val, (int, float)) and math.isfinite(float(num_val)) else None
                        m_row = {
                            "id": str(uuid.uuid4()),
                            "marker_name": m_name,
                            "raw_value": str(item.get("raw_value", "")),
                            "comparator": str(item.get("comparator", "="))[:10],
                            "numeric_value": num_clean,
                            "unit": str(item["unit"])[:40] if item.get("unit") else None,
                            "extraction_confidence": 0.85,
                        }
                        await db.execute(
                            text(
                                """
                                INSERT INTO public.report_markers
                                    (id, report_id, owner_id, revision, marker_name, raw_value, comparator, numeric_value, unit, extraction_confidence, user_verified)
                                VALUES
                                    (:id, :rid, :oid, 1, :name, :raw, :comp, :num, :unit, :conf, false)
                                """
                            ),
                            {
                                "id": m_row["id"],
                                "rid": report_id,
                                "oid": str(user.user_id),
                                "name": m_row["marker_name"],
                                "raw": m_row["raw_value"],
                                "comp": m_row["comparator"],
                                "num": m_row["numeric_value"],
                                "unit": m_row["unit"],
                                "conf": m_row["extraction_confidence"],
                            },
                        )
                        extracted_markers.append(m_row)
        except Exception:
            extracted_markers = []

    final_status = "NEEDS_VERIFICATION" if extracted_markers else "EXTRACTING"
    if extracted_markers:
        await db.execute(
            text("UPDATE public.reports SET status = 'NEEDS_VERIFICATION' WHERE id = :rid"),
            {"rid": report_id},
        )
        await db.execute(
            text("UPDATE public.jobs SET status = 'SUCCEEDED' WHERE id = :jid"),
            {"jid": job_id},
        )

    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="report_upload_queued",
        resource_type="report",
        resource_id=report_id,
        outcome=final_status.lower(),
        metadata={"mime": detected_mime, "bytes": len(data), "extracted_count": len(extracted_markers)},
    )
    await db.commit()
    return {
        "report_id": report_id,
        "job_id": job_id,
        "status": final_status,
        "revision": 1,
        "object_key": object_key,
        "extracted_markers": extracted_markers,
    }


@router.get("/report/{report_id}")
async def get_report(
    report_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    # Strictly owner-only; never leak whether another owner's report exists
    row = (
        await db.execute(
            text(
                """
                SELECT id, status, source_type, revision, verified_revision, expires_at, created_at, updated_at
                FROM public.reports
                WHERE id = :rid AND owner_id = :oid AND deleted_at IS NULL
                """
            ),
            {"rid": str(report_id), "oid": str(user.user_id)},
        )
    ).mappings().first()

    if not row:
        raise AppError(status_code=404, code="REPORT_NOT_FOUND", message="Report not found.")

    markers = (
        await db.execute(
            text(
                """
                SELECT id, marker_name, raw_value, comparator, numeric_value, unit,
                       report_ref_low, report_ref_high, report_ref_text, extraction_confidence, user_verified
                FROM public.report_markers
                WHERE report_id = :rid AND owner_id = :oid AND revision = :rev
                ORDER BY created_at ASC
                """
            ),
            {"rid": str(report_id), "oid": str(user.user_id), "rev": row["revision"]},
        )
    ).mappings().all()

    interp = (
        await db.execute(
            text(
                """
                SELECT id, verified_revision, deterministic_results, escalation_level, escalation_message,
                       ai_explanation, ai_provider, ai_model, created_at
                FROM public.interpretations
                WHERE report_id = :rid AND owner_id = :oid AND is_current = true
                ORDER BY created_at DESC LIMIT 1
                """
            ),
            {"rid": str(report_id), "oid": str(user.user_id)},
        )
    ).mappings().first()

    return {
        "report_id": str(row["id"]),
        "status": row["status"],
        "source_type": row["source_type"],
        "revision": row["revision"],
        "verified_revision": row["verified_revision"],
        "expires_at": row["expires_at"].isoformat() if row["expires_at"] else None,
        "markers": [{**dict(m), "id": str(m["id"])} for m in markers],
        "interpretation": {**dict(interp), "id": str(interp["id"])} if interp else None,
    }


@router.put("/report/{report_id}/verify")
async def verify_report(
    report_id: uuid.UUID,
    payload: VerifyReportRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text(
                """
                SELECT id, status, revision, deleted_at
                FROM public.reports
                WHERE id = :rid AND owner_id = :oid AND deleted_at IS NULL
                """
            ),
            {"rid": str(report_id), "oid": str(user.user_id)},
        )
    ).mappings().first()

    if not row:
        raise AppError(status_code=404, code="REPORT_NOT_FOUND", message="Report not found.")

    if row["revision"] != payload.expected_revision:
        raise AppError(
            status_code=409,
            code="STALE_REVISION",
            message=f"Expected revision {payload.expected_revision}, but current revision is {row['revision']}.",
        )

    new_revision = row["revision"]
    if payload.markers is not None:
        new_revision = row["revision"] + 1
        # Invalidate older interpretations on marker edit
        await db.execute(
            text("UPDATE public.interpretations SET is_current = false WHERE report_id = :rid"),
            {"rid": str(report_id)},
        )
        for m in payload.markers:
            await db.execute(
                text(
                    """
                    INSERT INTO public.report_markers
                        (id, report_id, owner_id, revision, marker_name, raw_value, comparator, numeric_value,
                         unit, report_ref_low, report_ref_high, report_ref_text, user_verified)
                    VALUES
                        (:id, :rid, :oid, :rev, :name, :raw, :comp, :num, :unit, :rlow, :rhigh, :rtxt, :ver)
                    """
                ),
                {
                    "id": str(uuid.uuid4()),
                    "rid": str(report_id),
                    "oid": str(user.user_id),
                    "rev": new_revision,
                    "name": m.marker_name,
                    "raw": m.raw_value,
                    "comp": m.comparator,
                    "num": _sanitize_finite(m.numeric_value),
                    "unit": m.unit,
                    "rlow": _sanitize_finite(m.report_ref_low),
                    "rhigh": _sanitize_finite(m.report_ref_high),
                    "rtxt": m.report_ref_text,
                    "ver": payload.confirm_verified,
                },
            )
    else:
        await db.execute(
            text(
                """
                UPDATE public.report_markers
                SET user_verified = :ver
                WHERE report_id = :rid AND revision = :rev
                """
            ),
            {"ver": payload.confirm_verified, "rid": str(report_id), "rev": new_revision},
        )

    new_status = "VERIFIED" if payload.confirm_verified else "NEEDS_VERIFICATION"
    verified_rev = new_revision if payload.confirm_verified else None
    await db.execute(
        text(
            """
            UPDATE public.reports
            SET revision = :rev, verified_revision = :vrev, status = :status, updated_at = timezone('utc', now())
            WHERE id = :rid
            """
        ),
        {"rev": new_revision, "vrev": verified_rev, "status": new_status, "rid": str(report_id)},
    )
    await db.commit()
    return {"report_id": str(report_id), "revision": new_revision, "verified_revision": verified_rev, "status": new_status}


@router.post("/report/interpret")
async def interpret_report(
    payload: InterpretReportRequest,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text(
                """
                SELECT id, status, revision, verified_revision, deleted_at
                FROM public.reports
                WHERE id = :rid AND owner_id = :oid AND deleted_at IS NULL
                """
            ),
            {"rid": str(payload.report_id), "oid": str(user.user_id)},
        )
    ).mappings().first()

    if not row:
        raise AppError(status_code=404, code="REPORT_NOT_FOUND", message="Report not found.")

    if row["status"] not in ("VERIFIED", "COMPLETE") or row["verified_revision"] != payload.verified_revision:
        raise AppError(
            status_code=409,
            code="VERIFICATION_REQUIRED",
            message="Report must be verified at the requested revision before interpretation.",
        )

    ok, reason = await check_report_job_preconditions(
        db,
        report_id=str(payload.report_id),
        owner_id=str(user.user_id),
        expected_revision=payload.verified_revision,
    )
    if not ok:
        raise AppError(status_code=409, code="PRECONDITION_FAILED", message=reason or "Precondition failed.")

    job_id, _ = await enqueue_idempotent_job(
        db,
        owner_id=user.user_id,
        job_type="report_interpret",
        target_id=str(payload.report_id),
        expected_revision=payload.verified_revision,
        idempotency_key=idempotency_key,
        payload={"report_id": str(payload.report_id), "verified_revision": payload.verified_revision},
    )

    markers = (
        await db.execute(
            text(
                """
                SELECT marker_name, raw_value, comparator, numeric_value, unit
                FROM public.report_markers
                WHERE report_id = :rid AND owner_id = :oid AND revision = :rev
                """
            ),
            {"rid": str(payload.report_id), "oid": str(user.user_id), "rev": payload.verified_revision},
        )
    ).mappings().all()

    rule_version_id = await _ensure_active_demo_rule_version(db)
    det = evaluate_markers([dict(m) for m in markers])

    abnormal_markers = [m for m in det["markers"] if m.get("classification") in ("LOW", "HIGH", "CRITICAL")]
    findings_summary = " ".join(
        f"{m['marker_name']} {m['classification']}"
        for m in (abnormal_markers if abnormal_markers else det["markers"][:3])
    )
    hf_recipes = await fetch_hf_recipes_for_findings(findings_summary, limit=3)

    ai_explanation = None
    ai_provider = None
    ai_model = None
    if payload.include_ai_explanation:
        try:
            sys_p = (
                "You explain validated lab marker classifications in simple educational language. "
                "NEVER change marker numbers, reference ranges, or classifications. "
                "NEVER diagnose or prescribe. If any marker is abnormal or critical, advise consulting a clinician "
                "and do NOT suggest home remedies as medical treatment. When dataset recipes are provided, "
                "briefly highlight which healthy recipes fit the user's nutritional profile."
            )
            recipe_context = [
                {"title": r["title"], "summary": r["summary"], "ingredients": r["ingredients"][:8]}
                for r in hf_recipes
            ]
            usr_p = (
                f"Validated deterministic results:\n{json.dumps(det, indent=2)}\n\n"
                f"Matched healthy recipes from Hugging Face dataset:\n{json.dumps(recipe_context, indent=2)}"
            )
            gen = await generate_with_fallback(
                sys_p,
                usr_p,
                language="en",
                providers_override=build_report_route(language="en"),
            )
            ai_explanation = gen.text
            ai_provider = gen.provider
            ai_model = gen.model
        except (ProviderUnavailableError, ProviderConfigError):
            ai_explanation = None

    interp_id = str(uuid.uuid4())
    await db.execute(
        text("UPDATE public.interpretations SET is_current = false WHERE report_id = :rid"),
        {"rid": str(payload.report_id)},
    )
    await db.execute(
        text(
            """
            INSERT INTO public.interpretations
                (id, report_id, owner_id, verified_revision, rule_version_id, deterministic_results,
                 escalation_level, escalation_message, ai_explanation, ai_provider, ai_model, is_current)
            VALUES
                (:id, :rid, :oid, :vrev, :rvid, CAST(:det AS jsonb), :elevel, :emsg, :aexp, :aprov, :amod, true)
            """
        ),
        {
            "id": interp_id,
            "rid": str(payload.report_id),
            "oid": str(user.user_id),
            "vrev": payload.verified_revision,
            "rvid": rule_version_id,
            "det": json.dumps(det),
            "elevel": det["escalation_level"],
            "emsg": det["escalation_message"],
            "aexp": ai_explanation,
            "aprov": ai_provider,
            "amod": ai_model,
        },
    )
    await db.execute(
        text("UPDATE public.reports SET status = 'COMPLETE', updated_at = timezone('utc', now()) WHERE id = :rid"),
        {"rid": str(payload.report_id)},
    )
    await db.execute(
        text("UPDATE public.jobs SET status = 'SUCCEEDED', updated_at = timezone('utc', now()) WHERE id = :jid"),
        {"jid": job_id},
    )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="report_interpreted",
        resource_type="report",
        resource_id=str(payload.report_id),
        outcome="success",
        metadata={"rule_version": det["rule_version_tag"], "escalation_level": det["escalation_level"]},
    )
    await db.commit()
    return {
        "report_id": str(payload.report_id),
        "interpretation_id": interp_id,
        "job_id": job_id,
        "status": "COMPLETE",
        "deterministic": det,
        "ai_explanation": ai_explanation,
        "ai_provider": ai_provider,
        "ai_model": ai_model,
        "recipe_recommendations": hf_recipes,
    }


@router.post("/report/delete")
async def delete_report(
    payload: DeleteReportRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text(
                """
                SELECT id FROM public.reports
                WHERE id = :rid AND owner_id = :oid AND deleted_at IS NULL
                """
            ),
            {"rid": str(payload.report_id), "oid": str(user.user_id)},
        )
    ).first()
    if not row:
        raise AppError(status_code=404, code="REPORT_NOT_FOUND", message="Report not found.")

    # Immediately deny access, cancel pending/running jobs, and purge derived rows
    await db.execute(
        text(
            """
            UPDATE public.reports
            SET status = 'DELETING', deleted_at = timezone('utc', now()), updated_at = timezone('utc', now())
            WHERE id = :rid AND owner_id = :oid
            """
        ),
        {"rid": str(payload.report_id), "oid": str(user.user_id)},
    )
    await db.execute(
        text(
            """
            UPDATE public.jobs
            SET status = 'CANCELLED', updated_at = timezone('utc', now())
            WHERE target_id = :rid AND owner_id = :oid AND status IN ('QUEUED', 'RUNNING')
            """
        ),
        {"rid": str(payload.report_id), "oid": str(user.user_id)},
    )
    await db.execute(
        text("DELETE FROM public.interpretations WHERE report_id = :rid AND owner_id = :oid"),
        {"rid": str(payload.report_id), "oid": str(user.user_id)},
    )
    await db.execute(
        text("DELETE FROM public.report_markers WHERE report_id = :rid AND owner_id = :oid"),
        {"rid": str(payload.report_id), "oid": str(user.user_id)},
    )
    await db.execute(
        text("UPDATE public.reports SET status = 'DELETED' WHERE id = :rid AND owner_id = :oid"),
        {"rid": str(payload.report_id), "oid": str(user.user_id)},
    )
    await record_audit_event(
        db,
        actor_id=user.user_id,
        action="report_deleted",
        resource_type="report",
        resource_id=str(payload.report_id),
        outcome="deleted",
    )
    await db.commit()
    return {"report_id": str(payload.report_id), "status": "DELETED"}


@router.get("/jobs/{job_id}")
async def get_job_status(
    job_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = (
        await db.execute(
            text(
                """
                SELECT id, job_type, target_id, expected_revision, status, attempts, max_attempts, error_code, error_message, created_at, updated_at
                FROM public.jobs
                WHERE id = :jid AND owner_id = :oid
                """
            ),
            {"jid": str(job_id), "oid": str(user.user_id)},
        )
    ).mappings().first()
    if not row:
        raise AppError(status_code=404, code="JOB_NOT_FOUND", message="Job not found.")
    return {**dict(row), "id": str(row["id"]), "target_id": str(row["target_id"])}
