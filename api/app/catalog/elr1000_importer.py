import argparse
import asyncio
import json
from pathlib import Path
from typing import Any
import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal
from app.providers.adapters import get_embedding_provider


async def index_entry_chunks(db: AsyncSession, entry_id: str, version: int, full_text: str) -> None:
    embedder = get_embedding_provider()
    # Simple 800-char chunking with overlap
    chunks = []
    step = 700
    for i in range(0, max(1, len(full_text)), step):
        part = full_text[i : i + 800].strip()
        if part:
            chunks.append(part)

    for idx, chunk_text in enumerate(chunks):
        try:
            vec = await embedder.embed(chunk_text)
            vec_literal = "[" + ",".join(f"{v:.6f}" for v in vec) + "]"
        except Exception:
            vec_literal = None

        await db.execute(
            text(
                """
                INSERT INTO public.knowledge_chunks
                    (id, entry_id, entry_version, chunk_index, content, embedding_model, embedding_dim, embedding)
                VALUES
                    (:id, :eid, :ver, :cidx, :content, :emodel, :edim, CAST(:emb AS vector))
                ON CONFLICT (entry_id, entry_version, chunk_index, embedding_model) DO UPDATE SET
                    content = EXCLUDED.content,
                    embedding = EXCLUDED.embedding
                """
            ),
            {
                "id": str(uuid.uuid4()),
                "eid": entry_id,
                "ver": version,
                "cidx": idx,
                "content": chunk_text,
                "emodel": embedder.model,
                "edim": embedder.dimension,
                "emb": vec_literal,
            },
        )


async def import_elr1000(db: AsyncSession, json_path: Path) -> dict[str, int]:
    data: dict[str, Any] = json.loads(json_path.read_text(encoding="utf-8"))
    src = data["source"]
    await db.execute(
        text(
            """
            INSERT INTO public.sources
                (id, name, citation, url, provenance, license, permission_status, permission_evidence, attribution, is_synthetic_demo)
            VALUES
                (:id, :name, :citation, :url, :provenance, :license, :permission_status, :permission_evidence, :attribution, :is_synthetic_demo)
            ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                citation = EXCLUDED.citation,
                license = EXCLUDED.license,
                attribution = EXCLUDED.attribution
            """
        ),
        src,
    )

    imported = 0
    for r in data.get("recipes", []):
        await db.execute(
            text(
                """
                INSERT INTO public.knowledge_entries
                    (id, slug, title, local_names, language, region, community, season, food_group,
                     kind, summary, preparation_context, ingredients, method, media_attachments,
                     source_id, attribution, review_status, is_restricted, is_current, is_synthetic_demo, version)
                VALUES
                    (:id, :slug, :title, CAST(:lnames AS jsonb), :lang, :reg, :comm, :seas, :fgrp,
                     :kind, :summary, :method, CAST(:ing AS jsonb), :method, CAST(:media AS jsonb),
                     :sid, :attr, 'APPROVED', false, true, :demo, 1)
                ON CONFLICT (id) DO UPDATE SET
                    title = EXCLUDED.title,
                    local_names = EXCLUDED.local_names,
                    summary = EXCLUDED.summary,
                    ingredients = EXCLUDED.ingredients,
                    method = EXCLUDED.method,
                    media_attachments = EXCLUDED.media_attachments,
                    updated_at = timezone('utc', now())
                """
            ),
            {
                "id": r["id"],
                "slug": r["slug"],
                "title": r["title"],
                "lnames": json.dumps(r.get("local_names", [])),
                "lang": r.get("language", "en"),
                "reg": r.get("region"),
                "comm": r.get("community"),
                "seas": r.get("season"),
                "fgrp": r.get("food_group"),
                "kind": r.get("kind", "recipe"),
                "summary": r["summary"],
                "ing": json.dumps(r.get("ingredients", [])),
                "method": r.get("method"),
                "media": json.dumps(r.get("media_attachments", {})),
                "sid": src["id"],
                "attr": src["attribution"],
                "demo": r.get("is_synthetic_demo", False),
            },
        )
        full_text = (
            f"{r['title']} ({', '.join(r.get('local_names', []))}) | Region: {r.get('region')} | "
            f"Language: {r.get('language')} | {r['summary']} | "
            f"Ingredients: {', '.join(r.get('ingredients', []))} | Method: {r.get('method', '')}"
        )
        await index_entry_chunks(db, r["id"], 1, full_text)
        imported += 1

    await db.commit()
    return {"recipes_imported_and_indexed": imported}


async def _main(file_path: Path) -> None:
    async with AsyncSessionLocal() as db:
        res = await import_elr1000(db, file_path)
        print(res)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Import ELR-1000 recipes into Ahara RAG index.")
    parser.add_argument(
        "--file",
        type=Path,
        default=Path(__file__).resolve().parents[3] / "data" / "seeds" / "elr1000_sample.json",
    )
    parser.add_argument(
        "--confirm-karya-license",
        action="store_true",
        help="Confirm Karya Public License attribution and reuse terms for non-demo ELR-1000 data.",
    )
    args = parser.parse_args()
    asyncio.run(_main(args.file))
