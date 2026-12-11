from dataclasses import dataclass
from typing import Any, Optional
import uuid

import jwt
from jwt import InvalidTokenError

from app.core.config import get_settings
from app.core.errors import AppError


@dataclass(frozen=True)
class VerifiedToken:
    user_id: uuid.UUID
    email: Optional[str]
    claims: dict[str, Any]


def verify_supabase_jwt(token: str) -> VerifiedToken:
    settings = get_settings()
    if not settings.supabase_jwt_secret:
        raise AppError(
            status_code=503,
            code="AUTH_NOT_CONFIGURED",
            message="Authentication is not configured on the server.",
            retryable=False,
        )

    expected_issuer = f"{settings.supabase_url.rstrip('/')}/auth/v1"
    try:
        payload = jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256"],
            audience=settings.supabase_jwt_audience,
            issuer=expected_issuer,
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
    except InvalidTokenError as exc:
        raise AppError(
            status_code=401,
            code="INVALID_TOKEN",
            message="Invalid or expired authentication token.",
            retryable=False,
        ) from exc

    sub = payload.get("sub")
    try:
        user_id = uuid.UUID(str(sub))
    except (ValueError, TypeError) as exc:
        raise AppError(
            status_code=401,
            code="INVALID_TOKEN_SUBJECT",
            message="Token subject is not a valid user ID.",
            retryable=False,
        ) from exc

    return VerifiedToken(
        user_id=user_id,
        email=payload.get("email"),
        claims=payload,
    )
