# Implementation Status

Last updated: 2026-12-11 (Post-Implementation Verification)

## Module & Requirement Status

| Module / Area | Scope IDs | Status | Evidence |
| --- | --- | --- | --- |
| Auth, DB Schema, RLS & Storage | Phase 1 | `VERIFIED_WORKING` | `supabase/migrations/202612110001_initial_schema.sql`, `api/app/auth/jwt.py`, `api/app/auth/deps.py`, `tests/unit/test_auth_and_health.py` (3/3 passed) |
| Food Explorer (`/foods`) | FRG | `VERIFIED_WORKING` | `api/app/catalog/router.py`, `api/app/catalog/importer.py`, `web/src/pages/FoodsPage.tsx`, `test_guest_catalog_excludes_restricted_and_unpermitted` |
| Traditional Knowledge Library (`/library`) | FRU | `VERIFIED_WORKING` | `web/src/pages/FoodsPage.tsx` (`mode="library"`), `api/app/catalog/router.py` |
| Grounded Food Q&A (`/ask`) | FRQ | `VERIFIED_WORKING` (Demo/Mock adapter) | `api/app/retrieval/router.py`, `api/app/safety/guardrails.py`, `api/app/providers/adapters.py`, `web/src/pages/AskPage.tsx`, `test_qa_grounding_refusal_no_context_and_restricted_exclusion` |
| Health Report Interpreter - Manual (`/reports`) | FRR | `VERIFIED_WORKING` (Demo rules) | `api/app/reports/router.py`, `api/app/reports/rules.py`, `data/rules/demo_rules_v1.json`, `web/src/pages/ReportsPage.tsx`, `test_report_lifecycle_cross_account_critical_and_deletion` |
| Health Report Interpreter - Upload/OCR | FRR | `PARTIAL` | Upload validation (`api/app/reports/upload.py`) and durable job enqueueing (`api/app/jobs/runner.py`) verified; live OCR/vision extraction awaits configured provider key |
| Community Contributor (`/contribute`) | FRC | `VERIFIED_WORKING` | `api/app/review/router.py`, `web/src/pages/ContributePage.tsx`, `test_contribution_review_credit_uniqueness_and_withdrawal` |
| Admin & Expert Review (`/admin`) | FRA | `VERIFIED_WORKING` | `api/app/review/router.py` (`/admin/review`, `/admin/audit`, `/admin/rules`, `/admin/routing`, `/admin/roles`), `web/src/pages/AdminPage.tsx` |
| Offline PWA, Queue, Hindi & Voice | NFR | `VERIFIED_WORKING` | `web/vite.config.ts`, `web/src/lib/db.ts`, `web/src/lib/i18n.ts`, `web/src/pages/AskPage.tsx` |
| Offline Manual-Entry Rules (Sec 9) | NFR Sec 9 | `VERIFIED_WORKING` (Demo-only) | `web/src/lib/rules.ts` + `api/app/reports/rules.py` share `data/rules/demo_rules_v1.json`; `web/src/lib/rules.test.ts` (2/2 passed). Marked `UNAPPROVED_DEMO_ONLY` pending clinical sign-off |

## Real Data vs. Synthetic Demo Counts

- **Real sourced entries:** `0`
- **Synthetic demo fixture entries:** `6` total (`4` eligible public entries, `1` `is_restricted=true`, `1` `permission_status='restricted'` excluded from public access)

## External Dependencies & Blockers

1. **Live AI Provider Keys:** `GEMINI_API_KEY`, `GROQ_API_KEY`, `SARVAM_API_KEY`, `OPENROUTER_API_KEY` are unset in `.env`. Live provider calls and Whisper transcription are unverified; deterministic demo adapters and fallback routing unit tests pass.
2. **Qualified Clinical Review:** `data/rules/demo_rules_v1.json` is explicitly `UNAPPROVED_DEMO_ONLY`.
3. **External Dataset Rights:** ELR-1000, IFCT, RecipeDB, and FKG.in require source-specific permission verification before ingestion.
