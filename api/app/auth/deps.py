from dataclasses import dataclass
from typing import Callable, FrozenSet, Optional
import uuid

from fastapi import Depends, Header
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.jwt import verify_supabase_jwt
from app.core.errors import AppError
from app.db.session import get_db


@dataclass(frozen=True)
class AuthenticatedUser:
    user_id: uuid.UUID
    email: Optional[str]
    roles: FrozenSet[str]

    def has_any_role(self, *allowed: str) -> bool:
        return bool(self.roles.intersection(allowed))


async def _load_trusted_roles(db: AsyncSession, user_id: uuid.UUID) -> FrozenSet[str]:
    result = await db.execute(
        text(
            """
            SELECT role::text
            FROM public.trusted_roles
            WHERE user_id = :uid AND revoked_at IS NULL
            """
        ),
        {"uid": str(user_id)},
    )
    roles = {row[0] for row in result.fetchall()}
    roles.add("user")
    return frozenset(roles)


async def get_optional_user(
    authorization: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> Optional[AuthenticatedUser]:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise AppError(
            status_code=401,
            code="INVALID_AUTH_HEADER",
            message="Authorization header must use Bearer token format.",
            retryable=False,
        )
    verified = verify_supabase_jwt(parts[1].strip())
    roles = await _load_trusted_roles(db, verified.user_id)
    return AuthenticatedUser(
        user_id=verified.user_id,
        email=verified.email,
        roles=roles,
    )


async def get_current_user(
    user: Optional[AuthenticatedUser] = Depends(get_optional_user),
) -> AuthenticatedUser:
    if user is None:
        raise AppError(
            status_code=401,
            code="AUTHENTICATION_REQUIRED",
            message="Authentication is required for this endpoint.",
            retryable=False,
        )
    return user


def require_roles(*allowed_roles: str) -> Callable[..., AuthenticatedUser]:
    async def _checker(
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> AuthenticatedUser:
        if not user.has_any_role(*allowed_roles):
            raise AppError(
                status_code=403,
                code="INSUFFICIENT_ROLE",
                message="You do not have permission to perform this action.",
                retryable=False,
            )
        return user

    return _checker
