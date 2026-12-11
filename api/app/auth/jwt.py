from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Optional
import uuid

import jwt
from jwt import InvalidTokenError, PyJWKClient

from app.core.config import get_settings
from app.core.errors import AppError


@dataclass(frozen=True)
class VerifiedToken:
    user_id: uuid.UUID
    email: Optional[str]
    claims: dict[str, Any]


@lru_cache(maxsize=4)
def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    return PyJWKClient(jwks_url, cache_keys=True, lifespan=3600)


def verify_supabase_jwt(token: str) -> VerifiedToken:
    settings = get_settings()
    if not settings.supabase_jwt_secret and not settings.supabase_url:
        raise AppError(
            status_code=503,
            code="AUTH_NOT_CONFIGURED",
            message="Authentication is not configured on the server.",
            retryable=False,
        )

    expected_issuer = f"{settings.supabase_url.rstrip('/')}/auth/v1"
    try:
        header = jwt.get_unverified_header(token)
        alg = str(header.get("alg") or "HS256")
        if alg in ("ES256", "RS256") and settings.supabase_url:
            jwks_url = f"{expected_issuer}/.well-known/jwks.json"
            signing_key = _get_jwks_client(jwks_url).get_signing_key_from_jwt(token).key
            decode_alg = alg
        else:
            if not settings.supabase_jwt_secret:
                raise InvalidTokenError("HS256 secret is not configured.")
            signing_key = settings.supabase_jwt_secret
            decode_alg = "HS256"

        payload = jwt.decode(
            token,
            signing_key,
            algorithms=[decode_alg],
            audience=settings.supabase_jwt_audience,
            issuer=expected_issuer,
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
    except (InvalidTokenError, Exception) as exc:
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
