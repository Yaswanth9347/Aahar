import json
from typing import Any, Optional
import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def record_audit_event(
    db: AsyncSession,
    *,
    actor_id: Optional[uuid.UUID | str],
    action: str,
    resource_type: str,
    resource_id: Optional[str],
    outcome: str,
    metadata: Optional[dict[str, Any]] = None,
) -> None:
    """Record minimal audit metadata with opaque IDs. Never pass raw health payloads or tokens."""
    await db.execute(
        text(
            """
            INSERT INTO public.audit_events
                (id, actor_id, action, resource_type, resource_id, outcome, metadata)
            VALUES
                (:id, :actor_id, :action, :resource_type, :resource_id, :outcome, CAST(:meta AS jsonb))
            """
        ),
        {
            "id": str(uuid.uuid4()),
            "actor_id": str(actor_id) if actor_id else None,
            "action": action,
            "resource_type": resource_type,
            "resource_id": resource_id,
            "outcome": outcome,
            "meta": json.dumps(metadata or {}),
        },
    )
