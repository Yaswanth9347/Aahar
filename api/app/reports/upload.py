import io
from typing import Tuple

from fastapi import UploadFile
from PIL import Image
from pypdf import PdfReader

from app.core.config import get_settings
from app.core.errors import AppError

ALLOWED_SIGNATURES = {
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "application/pdf": (b"%PDF-",),
}


async def read_and_validate_upload(file: UploadFile) -> Tuple[bytes, str]:
    """Read upload while enforcing max byte limit, magic-byte signatures,
    bounded image dimensions, and non-encrypted PDF page limits.
    """
    settings = get_settings()
    chunks = []
    total = 0
    while True:
        chunk = await file.read(65536)
        if not chunk:
            break
        total += len(chunk)
        if total > settings.max_upload_bytes:
            raise AppError(
                status_code=413,
                code="FILE_TOO_LARGE",
                message=f"File exceeds maximum allowed size of {settings.max_upload_bytes // (1024 * 1024)} MB.",
                retryable=False,
            )
        chunks.append(chunk)

    data = b"".join(chunks)
    if not data:
        raise AppError(status_code=400, code="EMPTY_FILE", message="Uploaded file is empty.")

    detected_mime = None
    for mime, sigs in ALLOWED_SIGNATURES.items():
        if any(data.startswith(sig) for sig in sigs):
            detected_mime = mime
            break

    if not detected_mime:
        raise AppError(
            status_code=415,
            code="UNSUPPORTED_FILE_TYPE",
            message="Only valid JPG, PNG, and PDF files are supported.",
            retryable=False,
        )

    if detected_mime in ("image/jpeg", "image/png"):
        try:
            with Image.open(io.BytesIO(data)) as img:
                img.verify()
            with Image.open(io.BytesIO(data)) as img2:
                w, h = img2.size
        except Exception as exc:
            raise AppError(
                status_code=400,
                code="MALFORMED_IMAGE",
                message="Uploaded image could not be decoded safely. Please re-upload or use manual entry.",
                retryable=False,
            ) from exc

        if w > settings.max_image_dimension or h > settings.max_image_dimension:
            raise AppError(
                status_code=400,
                code="IMAGE_DIMENSIONS_TOO_LARGE",
                message=f"Image dimensions ({w}x{h}) exceed {settings.max_image_dimension}px limit.",
                retryable=False,
            )

    elif detected_mime == "application/pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise AppError(
                    status_code=400,
                    code="ENCRYPTED_PDF",
                    message="Encrypted PDFs are not supported. Please upload an unencrypted file or enter values manually.",
                    retryable=False,
                )
            num_pages = len(reader.pages)
        except AppError:
            raise
        except Exception as exc:
            raise AppError(
                status_code=400,
                code="MALFORMED_PDF",
                message="Uploaded PDF is malformed. Please re-upload or use manual entry.",
                retryable=False,
            ) from exc

        if num_pages > settings.max_pdf_pages:
            raise AppError(
                status_code=400,
                code="PDF_TOO_MANY_PAGES",
                message=f"PDF has {num_pages} pages, exceeding the {settings.max_pdf_pages}-page limit.",
                retryable=False,
            )

    return data, detected_mime
