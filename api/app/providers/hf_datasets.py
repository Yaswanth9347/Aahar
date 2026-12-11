import ast
import re
from typing import Any, Dict, List, Optional, Tuple
import uuid

import httpx

from app.core.config import Settings, get_settings

_DATASET_SERVER_URL = "https://datasets-server.huggingface.co"
_HF_RECIPE_CACHE: Dict[str, Dict[str, Any]] = {}


def hf_entry_uuid(raw_id: str) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_URL, f"aahar-hf:{raw_id}")


def get_cached_hf_recipe(entry_id: str) -> Optional[Dict[str, Any]]:
    return _HF_RECIPE_CACHE.get(entry_id)

# Maps lab marker keywords to healthy search terms and nutrition scoring hints.
_MARKER_NUTRITION_PROFILES: Tuple[Tuple[Tuple[str, ...], str, Dict[str, Any]], ...] = (
    (
        ("hemoglobin", "haemoglobin", "iron", "ferritin", "tibc", "transferrin"),
        "spinach lentil",
        {"keywords": ("spinach", "lentil", "bean", "broccoli", "kale", "beet", "chickpea", "quinoa")},
    ),
    (
        ("cholesterol", "triglyceride", "ldl", "hdl"),
        "oatmeal fiber",
        {"keywords": ("oat", "salmon", "avocado", "walnut", "flax", "barley", "bean"), "max_cholesterol": 60.0, "min_fiber": 3.0},
    ),
    (
        ("glucose", "hba1c", "sugar"),
        "quinoa vegetable",
        {"keywords": ("quinoa", "lentil", "chickpea", "broccoli", "cauliflower", "salad", "soup"), "max_sugar": 10.0, "min_fiber": 3.0},
    ),
    (
        ("sgot", "sgpt", "ast", "alt", "bilirubin"),
        "turmeric vegetable",
        {"keywords": ("turmeric", "garlic", "broccoli", "carrot", "beet", "greens", "soup"), "max_fat": 15.0},
    ),
    (
        ("vitamin", "calcium", "b12"),
        "mushroom yogurt",
        {"keywords": ("mushroom", "yogurt", "salmon", "egg", "spinach", "almond", "sesame")},
    ),
)


def _parse_list_field(value: Any) -> List[str]:
    """Normalize list, JSON/Python list string, or R-style c(...) string into a clean list of strings."""
    if not value:
        return []
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v).strip()]
    text = str(value).strip()
    if text.startswith("c(") and text.endswith(")"):
        inner = text[2:-1]
        return [m.strip() for m in re.findall(r'"([^"]*)"|\'([^\']*)\'', inner) for m in m if m.strip()]
    if text.startswith("[") and text.endswith("]"):
        try:
            parsed = ast.literal_eval(text)
            if isinstance(parsed, list):
                return [str(v).strip() for v in parsed if str(v).strip()]
        except (ValueError, SyntaxError):
            pass
    return [part.strip() for part in text.splitlines() if part.strip()]


def _safe_float(value: Any) -> Optional[float]:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _build_query_and_hints(findings_text: str) -> Tuple[str, Dict[str, Any]]:
    """Derive a Hugging Face search query and nutrition filter hints from report findings."""
    fl = findings_text.lower()
    queries: List[str] = []
    merged_keywords: List[str] = []
    hints: Dict[str, Any] = {}

    for triggers, query_term, profile in _MARKER_NUTRITION_PROFILES:
        if any(t in fl for t in triggers):
            queries.append(query_term)
            merged_keywords.extend(profile.get("keywords", ()))
            for k, v in profile.items():
                if k != "keywords":
                    hints[k] = v

    if not queries:
        queries.append("healthy vegetable")
        merged_keywords.extend(["vegetable", "salad", "soup", "lentil", "oat", "spinach"])

    hints["keywords"] = tuple(dict.fromkeys(merged_keywords))
    return " ".join(queries[:2]), hints


def _score_row(row: Dict[str, Any], hints: Dict[str, Any]) -> float:
    """Score a dataset recipe row for relevance to the report's nutrition needs."""
    blob = " ".join(
        str(row.get(k) or "")
        for k in ("Name", "title", "Description", "Keywords", "RecipeCategory", "RecipeIngredientParts", "ingredients")
    ).lower()
    score = sum(2.0 for kw in hints.get("keywords", ()) if kw in blob)

    fiber = _safe_float(row.get("FiberContent"))
    sugar = _safe_float(row.get("SugarContent"))
    chol = _safe_float(row.get("CholesterolContent"))
    fat = _safe_float(row.get("FatContent"))

    if fiber is not None and fiber >= hints.get("min_fiber", 2.0):
        score += 1.5
    if sugar is not None and "max_sugar" in hints and sugar <= hints["max_sugar"]:
        score += 1.5
    if chol is not None and "max_cholesterol" in hints and chol <= hints["max_cholesterol"]:
        score += 1.5
    if fat is not None and "max_fat" in hints and fat <= hints["max_fat"]:
        score += 1.0
    return score


def _format_recipe_row(row: Dict[str, Any], dataset_name: str, row_idx: int) -> Dict[str, Any]:
    """Convert a Hugging Face dataset row into Ahara's RecipeItem schema."""
    title = str(row.get("Name") or row.get("title") or f"Recipe #{row_idx + 1}").strip()
    desc = str(row.get("Description") or row.get("description") or "").strip()
    ingredients = _parse_list_field(row.get("RecipeIngredientParts") or row.get("ingredients"))
    instructions = _parse_list_field(row.get("RecipeInstructions") or row.get("directions") or row.get("instructions"))
    method = "\n".join(f"{i + 1}. {step}" for i, step in enumerate(instructions)) if instructions else None

    nutrition_bits: List[str] = []
    for label, col, unit in (
        ("Calories", "Calories", "kcal"),
        ("Protein", "ProteinContent", "g"),
        ("Fiber", "FiberContent", "g"),
        ("Sugar", "SugarContent", "g"),
    ):
        val = _safe_float(row.get(col))
        if val is not None:
            nutrition_bits.append(f"{label}: {val:.0f}{unit}" if unit == "kcal" else f"{label}: {val:.1f}{unit}")

    summary_parts = [p for p in [desc, " | ".join(nutrition_bits)] if p]
    recipe_id = row.get("RecipeId") or row_idx
    raw_id = f"hf-{int(recipe_id) if isinstance(recipe_id, (int, float)) else recipe_id}"
    det_id = str(hf_entry_uuid(raw_id))

    item = {
        "id": det_id,
        "slug": raw_id,
        "title": title,
        "local_names": [],
        "region": str(row.get("RecipeCategory") or "Hugging Face Dataset"),
        "language": "en",
        "kind": "recipe",
        "summary": " — ".join(summary_parts) if summary_parts else "Healthy recipe matched from Hugging Face dataset.",
        "ingredients": ingredients[:20],
        "method": method,
        "media_attachments": {},
        "attribution": f"Dataset: {dataset_name}",
        "source_citation": f"Hugging Face Dataset ({dataset_name})",
    }
    _HF_RECIPE_CACHE[det_id] = item
    _HF_RECIPE_CACHE[raw_id] = item
    return item


async def fetch_hf_recipes_for_findings(
    findings_text: str,
    limit: int = 3,
    settings: Optional[Settings] = None,
) -> List[Dict[str, Any]]:
    """Query Hugging Face Dataset Viewer API without downloading the full dataset."""
    cfg = settings or get_settings()
    if not cfg.huggingface_api_key or not cfg.huggingface_recipe_dataset:
        return []

    query, hints = _build_query_and_hints(findings_text)
    headers = {"Authorization": f"Bearer {cfg.huggingface_api_key}"}
    base_params = {
        "dataset": cfg.huggingface_recipe_dataset,
        "config": cfg.huggingface_recipe_config,
        "split": cfg.huggingface_recipe_split,
    }

    rows: List[Tuple[int, Dict[str, Any]]] = []
    async with httpx.AsyncClient() as client:
        try:
            search_resp = await client.get(
                f"{_DATASET_SERVER_URL}/search",
                headers=headers,
                params={**base_params, "query": query, "offset": 0, "length": max(limit * 3, 10)},
                timeout=4.0,
            )
            if search_resp.status_code == 200:
                for item in search_resp.json().get("rows", []):
                    rows.append((item.get("row_idx", 0), item.get("row", {})))
        except httpx.HTTPError:
            pass

        # Fallback to /rows if /search index is loading (503), timed out, or returned nothing.
        if not rows:
            try:
                rows_resp = await client.get(
                    f"{_DATASET_SERVER_URL}/rows",
                    headers=headers,
                    params={**base_params, "offset": 0, "length": 40},
                    timeout=8.0,
                )
                if rows_resp.status_code == 200:
                    for item in rows_resp.json().get("rows", []):
                        rows.append((item.get("row_idx", 0), item.get("row", {})))
            except httpx.HTTPError:
                return []

    if not rows:
        return []

    ranked = sorted(rows, key=lambda item: _score_row(item[1], hints), reverse=True)
    return [_format_recipe_row(row, cfg.huggingface_recipe_dataset, idx) for idx, row in ranked[:limit]]


async def fetch_hf_catalog_recipes(
    limit: int = 25,
    offset: int = 0,
    query: Optional[str] = None,
    settings: Optional[Settings] = None,
) -> List[Dict[str, Any]]:
    """Fetch top catalog recipes directly from Hugging Face Dataset Viewer API."""
    cfg = settings or get_settings()
    if not cfg.huggingface_api_key or not cfg.huggingface_recipe_dataset:
        return []

    fetch_count = min(max(limit, 20), 50)
    headers = {"Authorization": f"Bearer {cfg.huggingface_api_key}"}
    base_params = {
        "dataset": cfg.huggingface_recipe_dataset,
        "config": cfg.huggingface_recipe_config,
        "split": cfg.huggingface_recipe_split,
    }

    rows: List[Tuple[int, Dict[str, Any]]] = []
    async with httpx.AsyncClient() as client:
        if query and query.strip():
            try:
                search_resp = await client.get(
                    f"{_DATASET_SERVER_URL}/search",
                    headers=headers,
                    params={**base_params, "query": query.strip(), "offset": offset, "length": fetch_count},
                    timeout=5.0,
                )
                if search_resp.status_code == 200:
                    for item in search_resp.json().get("rows", []):
                        rows.append((item.get("row_idx", 0), item.get("row", {})))
            except httpx.HTTPError:
                pass

        if not rows:
            try:
                rows_resp = await client.get(
                    f"{_DATASET_SERVER_URL}/rows",
                    headers=headers,
                    params={**base_params, "offset": offset, "length": fetch_count},
                    timeout=10.0,
                )
                if rows_resp.status_code == 200:
                    for item in rows_resp.json().get("rows", []):
                        rows.append((item.get("row_idx", 0), item.get("row", {})))
            except httpx.HTTPError:
                return []

    return [_format_recipe_row(row, cfg.huggingface_recipe_dataset, idx) for idx, row in rows[:fetch_count]]
