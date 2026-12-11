from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, File, Request, UploadFile
import httpx
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import AuthenticatedUser, get_optional_user
from app.core.config import get_settings
from app.core.errors import AppError, get_request_id
from app.db.session import get_db
from app.providers.adapters import generate_with_fallback, get_embedding_provider
from app.providers.base import ProviderConfigError, ProviderUnavailableError
from app.providers.hf_datasets import fetch_hf_recipes_for_findings
from app.safety.guardrails import check_question_safety, validate_answer_safety
from app.safety.prompts import QA_SYSTEM_PROMPT_V1

router = APIRouter(tags=["qa"])


class AskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)
    language: str = Field(default="en", pattern="^(en|hi)$")
    session_id: Optional[str] = Field(default=None, max_length=128)


class FeedbackRequest(BaseModel):
    answer_id: uuid.UUID
    helpful: Optional[bool] = None
    flagged_unsafe_or_wrong: bool = False
    comment: Optional[str] = Field(default=None, max_length=1000)


async def retrieve_eligible_passages(
    db: AsyncSession,
    query_text: str,
    limit: int = 8,
) -> List[dict]:
    """Retrieve eligible approved, unrestricted, current, permitted entries.
    Uses pgvector cosine similarity on knowledge_chunks (matching active embedding model)
    combined with lexical scoring. Never returns restricted/pending/withdrawn records.
    """
    _STOPWORDS = {"what", "are", "the", "and", "for", "with", "about", "how", "tell", "into", "from", "this", "that"}
    tokens = [
        t.strip(".,?!\"'()").lower()
        for t in query_text.split()
        if len(t.strip(".,?!\"'()")) >= 3 and t.strip(".,?!\"'()").lower() not in _STOPWORDS
    ]

    # 1. Try pgvector similarity on indexed chunks matching the active embedding model
    vector_hits: dict[str, float] = {}
    try:
        embedder = get_embedding_provider()
        q_vec = await embedder.embed(query_text)
        vec_lit = "[" + ",".join(f"{v:.6f}" for v in q_vec) + "]"
        v_rows = (
            await db.execute(
                text(
                    """
                    SELECT ke.id AS entry_id,
                           1.0 - (kc.embedding <=> CAST(:qvec AS vector)) AS sim
                    FROM public.knowledge_chunks kc
                    JOIN public.knowledge_entries ke ON ke.id = kc.entry_id AND ke.version = kc.entry_version
                    JOIN public.sources s ON s.id = ke.source_id
                    WHERE ke.review_status = 'APPROVED'
                      AND ke.is_restricted = false
                      AND ke.is_current = true
                      AND s.permission_status = 'permitted'
                      AND kc.embedding_model = :emodel
                      AND kc.embedding IS NOT NULL
                    ORDER BY kc.embedding <=> CAST(:qvec AS vector) ASC
                    LIMIT :lim
                    """
                ),
                {"qvec": vec_lit, "emodel": embedder.model, "lim": limit},
            )
        ).mappings().all()
        for vr in v_rows:
            if vr["sim"] is not None and float(vr["sim"]) >= 0.68:
                eid = str(vr["entry_id"])
                vector_hits[eid] = max(vector_hits.get(eid, 0.0), float(vr["sim"]))
    except Exception:
        pass

    rows = (
        await db.execute(
            text(
                """
                SELECT ke.id AS entry_id, ke.title, ke.local_names, ke.kind,
                       ke.region, ke.language, ke.ingredients, ke.method, ke.media_attachments,
                       ke.summary, ke.preparation_context, ke.attribution, ke.version AS entry_version,
                       s.id AS source_id, s.citation AS source_citation, s.url AS source_url,
                       ke.is_synthetic_demo
                FROM public.knowledge_entries ke
                JOIN public.sources s ON s.id = ke.source_id
                WHERE ke.review_status = 'APPROVED'
                  AND ke.is_restricted = false
                  AND ke.is_current = true
                  AND s.permission_status = 'permitted'
                ORDER BY ke.updated_at DESC
                """
            )
        )
    ).mappings().all()

    scored = []
    for r in rows:
        eid = str(r["entry_id"])
        haystack = f"{r['title']} {r['local_names']} {r['region'] or ''} {r['summary']} {r['preparation_context'] or ''} {r['ingredients'] or ''}".lower()
        lex_score = sum(1 for tok in tokens if tok in haystack)
        vec_score = vector_hits.get(eid, 0.0)
        if lex_score > 0 or vec_score >= 0.68:
            scored.append((lex_score * 2.0 + vec_score, dict(r)))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [item for _, item in scored[:limit]]


@router.post("/ask")
async def ask_question(
    payload: AskRequest,
    request: Request,
    user: Optional[AuthenticatedUser] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    request_id = get_request_id(request)
    answer_id = str(uuid.uuid4())

    # 1. Safety pre-check (never routes to another provider on refusal)
    is_safe, refusal_msg = check_question_safety(payload.question, payload.language)
    if not is_safe:
        await db.execute(
            text(
                """
                INSERT INTO public.qa_answers
                    (id, user_id, session_id, question, language, status, answer_text, citations, request_id)
                VALUES
                    (:id, :uid, :sid, :q, :lang, 'refused', :ans, '[]'::jsonb, :rid)
                """
            ),
            {
                "id": answer_id,
                "uid": str(user.user_id) if user else None,
                "sid": payload.session_id,
                "q": payload.question,
                "lang": payload.language,
                "ans": refusal_msg,
                "rid": request_id,
            },
        )
        await db.commit()
        return {
            "answer_id": answer_id,
            "status": "refused",
            "answer": refusal_msg,
            "citations": [],
            "provider": None,
            "model": None,
        }

    # 1b. Polite greeting guidance (no fabricated food facts)
    norm_q = payload.question.strip().lower().strip("!.,?")
    if norm_q in {"hi", "hello", "hey", "namaste", "namaskar", "नमस्ते", "नमस्कार", "हेलो"}:
        greet_msg = (
            "नमस्ते! मैं आहार (Aahar) हूँ। आप मुझसे रागी, सहजन (मोरिंगा), आंवला या पारंपरिक व्यंजनों के पोषण और बनाने की विधि के बारे में पूछ सकते हैं।"
            if payload.language == "hi"
            else "Hello! I am Aahar. Ask me about regional foods, nutrients, or traditional preparation practices in our approved library (for example: Ragi, Moringa, Amla, or Fermented Ambali)."
        )
        return {
            "answer_id": answer_id,
            "status": "answered",
            "answer": greet_msg,
            "citations": [],
            "provider": "ahara_guidance",
            "model": "static-greeting",
            "is_mock_provider": False,
        }

    # 2. Retrieve eligible evidence
    passages = await retrieve_eligible_passages(db, payload.question, limit=8)
    if not passages:
        no_ctx_msg = (
            "मेरे पास इस प्रश्न का उत्तर देने के लिए पर्याप्त स्वीकृत और सत्यापित जानकारी उपलब्ध नहीं है।"
            if payload.language == "hi"
            else "I do not have enough approved, sourced records in the library to answer this question."
        )
        await db.execute(
            text(
                """
                INSERT INTO public.qa_answers
                    (id, user_id, session_id, question, language, status, answer_text, citations, request_id)
                VALUES
                    (:id, :uid, :sid, :q, :lang, 'no_context', :ans, '[]'::jsonb, :rid)
                """
            ),
            {
                "id": answer_id,
                "uid": str(user.user_id) if user else None,
                "sid": payload.session_id,
                "q": payload.question,
                "lang": payload.language,
                "ans": no_ctx_msg,
                "rid": request_id,
            },
        )
        await db.commit()
        return {
            "answer_id": answer_id,
            "status": "no_context",
            "answer": no_ctx_msg,
            "citations": [],
            "provider": None,
            "model": None,
        }

    # 3. Build evidence prompt & citations (up to 5 citations), including nutrients
    top_passages = passages[:5]
    evidence_lines = []
    citations = []
    allowed_ids = set()
    for idx, p in enumerate(top_passages, start=1):
        eid = str(p["entry_id"])
        allowed_ids.add(eid)
        nut_rows = (
            await db.execute(
                text(
                    """
                    SELECT nutrient_name, amount, unit, measurement_basis
                    FROM public.food_nutrients
                    WHERE entry_id = :eid
                    ORDER BY nutrient_name ASC
                    """
                ),
                {"eid": eid},
            )
        ).mappings().all()
        nut_str = ""
        if nut_rows:
            parts = [
                f"{n['nutrient_name']}: {float(n['amount']):g} {n['unit']} ({n['measurement_basis']})"
                for n in nut_rows
                if n["amount"] is not None
            ]
            if parts:
                nut_str = " | Nutrients: " + "; ".join(parts)

        evidence_lines.append(
            f"[Evidence {idx}] {p['title']}: {p['summary']}{nut_str}"
        )
        citations.append(
            {
                "entry_id": eid,
                "source_id": str(p["source_id"]),
                "entry_version": p["entry_version"],
                "title": p["title"],
                "source_citation": p["source_citation"],
                "is_synthetic_demo": p["is_synthetic_demo"],
            }
        )

    sys_prompt = QA_SYSTEM_PROMPT_V1.format(language="Hindi" if payload.language == "hi" else "English")
    user_prompt = f"Question: {payload.question}\n\n" + "\n".join(evidence_lines)

    try:
        gen = await generate_with_fallback(sys_prompt, user_prompt, language=payload.language)
    except (ProviderUnavailableError, ProviderConfigError) as exc:
        raise AppError(
            status_code=503,
            code="PROVIDER_UNAVAILABLE",
            message=f"AI generation is currently unavailable: {exc}",
            retryable=True,
        ) from exc

    # 4. Validate output safety
    out_ok, out_err = validate_answer_safety(gen.text, allowed_ids)
    if not out_ok:
        return {
            "answer_id": answer_id,
            "status": "refused",
            "answer": "Response blocked by safety validation.",
            "citations": [],
            "provider": gen.provider,
            "model": gen.model,
        }

    import json
    await db.execute(
        text(
            """
            INSERT INTO public.qa_answers
                (id, user_id, session_id, question, language, status, answer_text, citations, provider, model, request_id)
            VALUES
                (:id, :uid, :sid, :q, :lang, 'answered', :ans, CAST(:cit AS jsonb), :prov, :mod, :rid)
            """
        ),
        {
            "id": answer_id,
            "uid": str(user.user_id) if user else None,
            "sid": payload.session_id,
            "q": payload.question,
            "lang": payload.language,
            "ans": gen.text,
            "cit": json.dumps(citations),
            "prov": gen.provider,
            "mod": gen.model,
            "rid": request_id,
        },
    )
    await db.commit()
    return {
        "answer_id": answer_id,
        "status": "answered",
        "answer": gen.text,
        "citations": citations,
        "provider": gen.provider,
        "model": gen.model,
        "is_mock_provider": gen.is_mock,
    }


@router.post("/ask/feedback", status_code=201)
async def submit_qa_feedback(
    payload: FeedbackRequest,
    user: Optional[AuthenticatedUser] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    exists = (
        await db.execute(
            text("SELECT 1 FROM public.qa_answers WHERE id = :aid"),
            {"aid": str(payload.answer_id)},
        )
    ).scalar_one_or_none()
    if not exists:
        raise AppError(status_code=404, code="ANSWER_NOT_FOUND", message="Answer not found.")

    fid = str(uuid.uuid4())
    await db.execute(
        text(
            """
            INSERT INTO public.qa_feedback (id, answer_id, user_id, helpful, flagged_unsafe_or_wrong, comment)
            VALUES (:id, :aid, :uid, :helpful, :flagged, :comment)
            """
        ),
        {
            "id": fid,
            "aid": str(payload.answer_id),
            "uid": str(user.user_id) if user else None,
            "helpful": payload.helpful,
            "flagged": payload.flagged_unsafe_or_wrong,
            "comment": payload.comment,
        },
    )
    await db.commit()
    return {"id": fid, "recorded": True}


@router.post("/voice/transcribe")
async def transcribe_voice(
    file: UploadFile = File(...),
    language: str = "en",
) -> dict:
    settings = get_settings()
    if not settings.groq_api_key:
        raise AppError(
            status_code=503,
            code="SPEECH_NOT_CONFIGURED",
            message="Online Whisper transcription is not configured. Please use browser speech or text input.",
            retryable=False,
        )

    content = await file.read(settings.max_voice_upload_bytes + 1)
    if len(content) > settings.max_voice_upload_bytes:
        raise AppError(status_code=413, code="AUDIO_TOO_LARGE", message="Audio file exceeds 5 MB limit.")

    async with httpx.AsyncClient(timeout=settings.provider_timeout_seconds) as client:
        resp = await client.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {settings.groq_api_key}"},
            data={"model": settings.groq_whisper_model, "language": language},
            files={"file": (file.filename or "audio.webm", content, file.content_type or "audio/webm")},
        )
    if resp.status_code >= 400:
        raise AppError(status_code=502, code="SPEECH_UPSTREAM_ERROR", message="Transcription provider failed.", retryable=True)
    return {"transcript": resp.json().get("text", ""), "provider": "groq", "model": settings.groq_whisper_model}


class DiscoverRequest(BaseModel):
    query: str = Field(default="", max_length=1000)
    report_findings: Optional[str] = Field(default=None, max_length=1000)
    language: str = Field(default="en", pattern="^(en|hi)$")


@router.post("/rag/discover")
async def discover_tribal_remedies(
    payload: DiscoverRequest,
    request: Request,
    user: Optional[AuthenticatedUser] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    findings = (payload.report_findings or "").strip()
    expanded_terms = []
    if findings:
        fl = findings.lower()
        if any(k in fl for k in ("hemoglobin", "haemoglobin", "iron", "ferritin", "tibc", "transferrin")):
            expanded_terms.append("iron leafy greens millet moringa ragi saag")
        if any(k in fl for k in ("cholesterol", "triglyceride", "ldl", "hdl", "glucose")):
            expanded_terms.append("millet fiber fermented ragi madua sesame")
        if any(k in fl for k in ("sgot", "sgpt", "ast", "alt", "bilirubin", "vitamin")):
            expanded_terms.append("amla papaya moringa traditional fermented")
        if not expanded_terms:
            expanded_terms.append("millet leafy greens traditional foods")

    combined = " ".join(p for p in [payload.query.strip(), findings, " ".join(expanded_terms)] if p)
    if len(combined) < 2:
        raise AppError(status_code=400, code="QUERY_REQUIRED", message="Provide a question or report findings.")
    res = await ask_question(
        AskRequest(question=combined, language=payload.language),
        request=request,
        user=user,
        db=db,
    )
    passages = await retrieve_eligible_passages(db, combined, limit=5) if res["status"] == "answered" else []
    local_recipes = [
        {
            "id": str(p["entry_id"]),
            "title": p["title"],
            "local_names": p["local_names"],
            "region": p.get("region"),
            "language": p.get("language"),
            "kind": p["kind"],
            "summary": p["summary"],
            "ingredients": p.get("ingredients") or [],
            "method": p.get("method") or p.get("preparation_context"),
            "media_attachments": p.get("media_attachments") or {},
            "attribution": p.get("attribution"),
            "source_citation": p["source_citation"],
        }
        for p in passages
    ]
    hf_recipes = await fetch_hf_recipes_for_findings(findings or combined, limit=3)
    res["recipes"] = [*hf_recipes, *local_recipes]
    if hf_recipes:
        recipe_lines = "\n".join(f"- **{r['title']}**: {r['summary']}" for r in hf_recipes)
        if res["status"] != "answered":
            res["status"] = "answered"
            res["answer"] = (
                "Based on your report values, here are healthy recipe suggestions from the connected Hugging Face dataset "
                "(for educational nutrition support only, not medical treatment):\n\n"
                f"{recipe_lines}"
            )
        else:
            res["answer"] = (
                f"{res.get('answer', '').rstrip()}\n\n"
                "**Dataset-Matched Healthy Recipes:**\n"
                f"{recipe_lines}"
            )
    return res
