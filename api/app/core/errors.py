import uuid
from typing import Any, Optional

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel


class ErrorEnvelope(BaseModel):
    code: str
    message: str
    retryable: bool = False
    request_id: str


class AppError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        retryable: bool = False,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retryable = retryable
        super().__init__(message)


def get_request_id(request: Request) -> str:
    rid = getattr(request.state, "request_id", None)
    if not rid:
        rid = str(uuid.uuid4())
        request.state.request_id = rid
    return rid


async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    body = ErrorEnvelope(
        code=exc.code,
        message=exc.message,
        retryable=exc.retryable,
        request_id=get_request_id(request),
    )
    return JSONResponse(status_code=exc.status_code, content=body.model_dump())


async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    code = "HTTP_ERROR"
    if exc.status_code == 401:
        code = "UNAUTHORIZED"
    elif exc.status_code == 403:
        code = "FORBIDDEN"
    elif exc.status_code == 404:
        code = "NOT_FOUND"
    elif exc.status_code == 409:
        code = "CONFLICT"
    elif exc.status_code == 422:
        code = "VALIDATION_ERROR"

    detail: Any = exc.detail
    message = detail if isinstance(detail, str) else "Request failed"
    body = ErrorEnvelope(
        code=code,
        message=message,
        retryable=exc.status_code >= 500,
        request_id=get_request_id(request),
    )
    return JSONResponse(status_code=exc.status_code, content=body.model_dump())


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    body = ErrorEnvelope(
        code="INTERNAL_ERROR",
        message="An unexpected error occurred.",
        retryable=True,
        request_id=get_request_id(request),
    )
    return JSONResponse(status_code=500, content=body.model_dump())
