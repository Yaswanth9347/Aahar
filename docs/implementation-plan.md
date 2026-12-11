# Implementation Plan

## Architecture Overview

- **Frontend (`web/`)**: React, TypeScript, Vite, Tailwind CSS (dark mode default), `vite-plugin-pwa` (Workbox), Dexie (IndexedDB), Fuse.js, English/Hindi i18n.
- **Backend (`api/`)**: Python, FastAPI, Pydantic v2, SQLAlchemy (asyncpg) against Supabase PostgreSQL + `pgvector`, modular packages (`auth`, `catalog`, `reports`, `retrieval`, `providers`, `review`, `safety`, `jobs`, `audit`), DB-backed durable job runner.
- **Database & Storage (`supabase/`)**: Local Supabase stack via Docker (`supabase start`), SQL migrations in `supabase/migrations/`, RLS policies, private storage buckets.
- **Verification (`tests/`)**: `pytest` for backend API, RLS/cross-account security, jobs, and rules; `Vitest` + `Playwright` for frontend and offline PWA journeys.

## Phased Execution

1. **Phase 1 - Foundation**: Supabase local stack, core SQL schema + RLS + Storage buckets, FastAPI app skeleton, JWT verification, role checks, `/healthz`, `/readyz`, cross-account/role-escalation tests.
2. **Phase 2 - Catalog & Offline Browsing**: Permitted/synthetic seed manifest & idempotent importer, `/foods`, `/search`, `/catalog/snapshot`, `/library`, correction suggestions, IndexedDB cache.
3. **Phase 3 - Grounded Food Q&A**: Embedding & generation provider adapters, eligibility pre-filtering, citation verification, safety refusal, `/ask` & `/ask/feedback`.
4. **Phase 4 - Manual Health Report Workflow**: Consents, manual marker entry, state machine & revisions, deterministic rule engine (`DEMO_ONLY` bundle), fixed critical escalation, hard deletion.
5. **Phase 5 - Upload & Extraction**: Safe JPG/PNG/PDF upload, private storage, durable job runner for extraction/interpretation, side-by-side verification, cancellation/deletion race protection.
6. **Phase 6 - Contribution, Review & Simulated Benefit**: `/contribute`, `/admin`, facilitator attribution, review workflow, unique simulated credit ledger, outbox indexing, withdrawal tombstones.
7. **Phase 7 - Offline, Language & Voice**: Offline question queue, reconnect/logout isolation, saved-answer invalidation, English/Hindi UI, browser speech + Whisper adapter, shared Python/TS offline rule evaluator.
8. **Phase 8 - Release Verification & Demo**: Full test suite, clean-checkout rehearsal, demo script, backup/restore documentation.
