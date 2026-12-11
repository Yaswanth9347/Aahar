# Ahara — Bridging Nutritional Health & Traditional Knowledge

An offline-first, voice-assisted Progressive Web App (PWA) for regional food knowledge, grounded Q&A, community knowledge stewardship, and deterministic health report interpretation.

> **Important Safety & Demo Notice:** Traditional food practices are shared strictly as educational cultural heritage and are never medical treatment. Clinical threshold rules in `data/rules/demo_rules_v1.json` are labelled `UNAPPROVED_DEMO_ONLY` until qualified clinical review is completed.

## Architecture

```
web/ (React + TypeScript + Vite + Tailwind + Dexie/IndexedDB + Fuse.js + Workbox PWA)
  │
  ▼  /api/v1 (REST + JWT Auth)
api/ (Python + FastAPI + Pydantic + SQLAlchemy asyncpg + Deterministic Rules + Provider Adapters)
  │
  ▼  SQL + pgvector + RLS + Private Storage
supabase/ (Local Supabase PostgreSQL 17, Auth, Storage, Migrations)
```

## Setup & Start Commands

### 1. Start Local Supabase & Apply Migrations
```bash
supabase start
```

### 2. Configure Environment & Seed Demo Data
```bash
cp .env.example .env
# Populate SUPABASE_JWT_SECRET from: supabase status -o env
cd api
uv venv .venv
uv pip install --python .venv/bin/python -e ".[dev]"
.venv/bin/python -m app.catalog.importer
```

### 3. Run Backend API
```bash
cd api
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
- Health: `GET http://localhost:8000/api/v1/healthz`
- Readiness: `GET http://localhost:8000/api/v1/readyz`
- OpenAPI docs: `http://localhost:8000/docs`

### 4. Run Frontend PWA
```bash
cd web
npm install
npm run dev
```
- Local UI: `http://localhost:5173`
- Production build: `npm run build`

## Test Commands

- **Backend unit & integration tests** (against local Supabase PostgreSQL):
  ```bash
  cd api && .venv/bin/pytest -c pyproject.toml ../tests -v
  ```
- **Frontend golden-rule parity tests**:
  ```bash
  cd web && npm test
  ```

## Consent, Retention & Backup/Restore

- **Consents:** Processing consent (`report_processing`) is separate from optional saved history (`report_saved_history`). Declining saved history sets `expires_at` (default 24h).
- **Deletion:** `POST /api/v1/report/delete` immediately sets `deleted_at`, cancels pending/running jobs, purges markers/interpretations, and audits the deletion.
- **Backup & Restore:** Export PostgreSQL via `pg_dump` and private storage buckets on a daily schedule. Any restore procedure must replay `audit_events` (`action = 'report_deleted'`) and `catalog_tombstones` so deleted reports and withdrawn entries are never resurrected.

## Demo Script

1. Open `/foods` and click **Sync Offline Catalog**; toggle offline mode and search `Ragi` or `रागी`.
2. Open `/ask`, switch to Hindi (`हिंदी`), ask a question using voice/text, and inspect grounded citations.
3. Open `/reports`, accept processing consent, enter synthetic `Hemoglobin = 5.8 g/dL`, verify, and observe the fixed `CRITICAL_FIXED` escalation alert without AI.
4. Open `/contribute` and `/admin` to submit a knowledge entry, approve it as a reviewer, verify one simulated credit in `benefit_ledger`, and withdraw it to confirm immediate exclusion from `/foods`.
