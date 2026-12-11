import hashlib
import json
from typing import Any, Optional, Tuple
import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError


def compute_payload_hash(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


async def enqueue_idempotent_job(
    db: AsyncSession,
    *,
    owner_id: Optional[uuid.UUID | str],
    job_type: str,
    target_id: str,
    expected_revision: Optional[int],
    idempotency_key: Optional[str],
    payload: dict[str, Any],
    max_attempts: int = 3,
) -> Tuple[str, bool]:
    """Create or return an existing durable job for (owner_id, job_type, idempotency_key).
    Raises 409 CONFLICT if the same idempotency_key is reused with a different payload.
    Returns (job_id, created_new).
    """
    payload_hash = compute_payload_hash(payload)
    owner_str = str(owner_id) if owner_id else None

    if idempotency_key and owner_str:
        existing = (
            await db.execute(
                text(
                    """
                    SELECT id, payload_hash, status
                    FROM public.jobs
                    WHERE owner_id = :oid AND job_type = :jtype AND idempotency_key = :ikey
                    """
                ),
                {"oid": owner_str, "jtype": job_type, "ikey": idempotency_key},
            )
        ).mappings().first()
        if existing:
            if existing["payload_hash"] != payload_hash:
                raise AppError(
                    status_code=409,
                    code="IDEMPOTENCY_CONFLICT",
                    message="Idempotency key was already used with a different payload.",
                    retryable=False,
                )
            return str(existing["id"]), False

    job_id = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.jobs
                (id, owner_id, job_type, target_id, expected_revision, idempotency_key, payload_hash, status, attempts, max_attempts)
            VALUES
                (:id, :oid, :jtype, :tid, :rev, :ikey, :phash, 'QUEUED', 0, :max_att)
            """
        ),
        {
            "id": job_id,
            "oid": owner_str,
            "jtype": job_type,
            "tid": target_id,
            "rev": expected_revision,
            "ikey": idempotency_key,
            "phash": payload_hash,
            "max_att": max_attempts,
        },
    )
    return job_id, True


async def check_report_job_preconditions(
    db: AsyncSession,
    *,
    report_id: str,
    owner_id: str,
    expected_revision: Optional[int],
) -> Tuple[bool, Optional[str]]:
    """Recheck ownership, active state, non-deleted, processing consent, and revision
    before any external provider call or before committing a job result.
    """
    row = (
        await db.execute(
            text(
                """
                SELECT r.status, r.deleted_at, r.revision, r.verified_revision,
                       c.granted AS consent_granted, c.revoked_at AS consent_revoked
                FROM public.reports r
                LEFT JOIN public.consents c ON c.id = r.processing_consent_id
                WHERE r.id = :rid AND r.owner_id = :oid
                """
            ),
            {"rid": report_id, "oid": owner_id},
        )
    ).mappings().first()

    if not row:
        return False, "Report not found or not owned by user."
    if row["deleted_at"] is not None or row["status"] in ("DELETING", "DELETED"):
        return False, "Report is deleted or being deleted."
    if not row["consent_granted"] or row["consent_revoked"] is not None:
        return False, "Processing consent is missing or revoked."
    if expected_revision is not None and row["revision"] != expected_revision:
        return False, f"Stale revision: expected {expected_revision}, current {row['revision']}."
    return True, None
