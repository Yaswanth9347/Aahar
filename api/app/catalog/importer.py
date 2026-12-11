import asyncio
import json
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal


async def import_manifest(db: AsyncSession, manifest_path: Path) -> dict[str, int]:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    base_dir = manifest_path.parent
    counts = {"sources": 0, "entries": 0, "nutrients": 0}

    for dataset in manifest.get("datasets", []):
        data_file = base_dir / dataset["file"]
        payload: dict[str, Any] = json.loads(data_file.read_text(encoding="utf-8"))

        for src in payload.get("sources", []):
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
                        url = EXCLUDED.url,
                        provenance = EXCLUDED.provenance,
                        license = EXCLUDED.license,
                        permission_status = EXCLUDED.permission_status,
                        permission_evidence = EXCLUDED.permission_evidence,
                        attribution = EXCLUDED.attribution,
                        is_synthetic_demo = EXCLUDED.is_synthetic_demo
                    """
                ),
                src,
            )
            counts["sources"] += 1

        for entry in payload.get("entries", []):
            tags = entry.get("tags", [])
            nutrients = entry.get("nutrients", [])
            await db.execute(
                text(
                    """
                    INSERT INTO public.knowledge_entries
                        (id, slug, title, local_names, language, region, community, season,
                         food_group, food_form, kind, summary, preparation_context,
                         source_id, attribution, review_status, is_restricted, is_current,
                         is_synthetic_demo, version)
                    VALUES
                        (:id, :slug, :title, CAST(:local_names AS jsonb), :language, :region, :community, :season,
                         :food_group, :food_form, :kind, :summary, :preparation_context,
                         :source_id, :attribution, :review_status, :is_restricted, :is_current,
                         :is_synthetic_demo, :version)
                    ON CONFLICT (id) DO UPDATE SET
                        title = EXCLUDED.title,
                        local_names = EXCLUDED.local_names,
                        region = EXCLUDED.region,
                        community = EXCLUDED.community,
                        season = EXCLUDED.season,
                        food_group = EXCLUDED.food_group,
                        food_form = EXCLUDED.food_form,
                        kind = EXCLUDED.kind,
                        summary = EXCLUDED.summary,
                        preparation_context = EXCLUDED.preparation_context,
                        review_status = EXCLUDED.review_status,
                        is_restricted = EXCLUDED.is_restricted,
                        is_current = EXCLUDED.is_current,
                        is_synthetic_demo = EXCLUDED.is_synthetic_demo,
                        version = EXCLUDED.version,
                        updated_at = timezone('utc', now())
                    """
                ),
                {
                    "id": entry["id"],
                    "slug": entry["slug"],
                    "title": entry["title"],
                    "local_names": json.dumps(entry.get("local_names", [])),
                    "language": entry.get("language", "en"),
                    "region": entry.get("region"),
                    "community": entry.get("community"),
                    "season": entry.get("season"),
                    "food_group": entry.get("food_group"),
                    "food_form": entry.get("food_form"),
                    "kind": entry["kind"],
                    "summary": entry["summary"],
                    "preparation_context": entry.get("preparation_context"),
                    "source_id": entry["source_id"],
                    "attribution": entry["attribution"],
                    "review_status": entry.get("review_status", "PENDING"),
                    "is_restricted": entry.get("is_restricted", False),
                    "is_current": entry.get("is_current", True),
                    "is_synthetic_demo": entry.get("is_synthetic_demo", False),
                    "version": entry.get("version", 1),
                },
            )
            counts["entries"] += 1

            # Replace nutrients idempotently for this entry
            await db.execute(
                text("DELETE FROM public.food_nutrients WHERE entry_id = :eid"),
                {"eid": entry["id"]},
            )
            for nut in nutrients:
                await db.execute(
                    text(
                        """
                        INSERT INTO public.food_nutrients
                            (entry_id, nutrient_name, amount, unit, measurement_basis, source_id)
                        VALUES
                            (:entry_id, :nutrient_name, :amount, :unit, :measurement_basis, :source_id)
                        """
                    ),
                    {
                        "entry_id": entry["id"],
                        "nutrient_name": nut["nutrient_name"],
                        "amount": nut.get("amount"),
                        "unit": nut["unit"],
                        "measurement_basis": nut["measurement_basis"],
                        "source_id": nut["source_id"],
                    },
                )
                counts["nutrients"] += 1

            for tag_name in tags:
                await db.execute(
                    text(
                        "INSERT INTO public.tags (name) VALUES (:name) ON CONFLICT (name) DO NOTHING"
                    ),
                    {"name": tag_name},
                )
                await db.execute(
                    text(
                        """
                        INSERT INTO public.entry_tags (entry_id, tag_id)
                        SELECT :eid, t.id FROM public.tags t WHERE t.name = :name
                        ON CONFLICT DO NOTHING
                        """
                    ),
                    {"eid": entry["id"], "name": tag_name},
                )

    await db.commit()
    return counts


async def _main() -> None:
    manifest = Path(__file__).resolve().parents[3] / "data" / "seeds" / "manifest.json"
    async with AsyncSessionLocal() as db:
        result = await import_manifest(db, manifest)
        print(f"Imported seed manifest: {result}")


if __name__ == "__main__":
    asyncio.run(_main())
