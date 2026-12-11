-- ==============================================================================
-- Ahara Initial Schema Migration
-- Includes: extensions, core entities, RLS policies, private storage buckets
-- ==============================================================================

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- 2. Enum / Helper Types
DO $$ BEGIN
    CREATE TYPE app_role AS ENUM ('user', 'contributor', 'reviewer', 'admin');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- 3. Profiles & Trusted Role Assignments
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT,
    preferred_language TEXT NOT NULL DEFAULT 'en',
    community_name TEXT,
    region TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.trusted_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    role app_role NOT NULL,
    granted_by UUID REFERENCES public.profiles(id),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    revoked_at TIMESTAMPTZ,
    UNIQUE (user_id, role)
);

-- Helper function for RLS role checks (SECURITY DEFINER so it can read trusted_roles safely)
CREATE OR REPLACE FUNCTION public.has_trusted_role(p_user_id UUID, p_roles app_role[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.trusted_roles tr
        WHERE tr.user_id = p_user_id
          AND tr.role = ANY(p_roles)
          AND tr.revoked_at IS NULL
    );
$$;

-- 4. Sources, Knowledge Entries, Nutrients & Tags
CREATE TABLE IF NOT EXISTS public.sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    citation TEXT NOT NULL,
    url TEXT,
    provenance TEXT NOT NULL,
    license TEXT NOT NULL,
    permission_status TEXT NOT NULL CHECK (permission_status IN ('permitted', 'pending', 'restricted', 'denied')),
    permission_evidence TEXT,
    attribution TEXT NOT NULL,
    is_synthetic_demo BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.knowledge_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    local_names JSONB NOT NULL DEFAULT '[]'::jsonb,
    language TEXT NOT NULL DEFAULT 'en',
    region TEXT,
    community TEXT,
    season TEXT,
    food_group TEXT,
    food_form TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('food_composition', 'recipe', 'cultural_practice')),
    summary TEXT NOT NULL,
    preparation_context TEXT,
    image_url TEXT,
    image_permitted BOOLEAN NOT NULL DEFAULT false,
    source_id UUID NOT NULL REFERENCES public.sources(id),
    attribution TEXT NOT NULL,
    review_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (review_status IN ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'WITHDRAWN')),
    is_restricted BOOLEAN NOT NULL DEFAULT false,
    is_current BOOLEAN NOT NULL DEFAULT true,
    is_synthetic_demo BOOLEAN NOT NULL DEFAULT false,
    version INTEGER NOT NULL DEFAULT 1,
    created_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    withdrawn_at TIMESTAMPTZ,
    UNIQUE (slug, version)
);

CREATE INDEX IF NOT EXISTS idx_ke_eligible
    ON public.knowledge_entries (review_status, is_restricted, is_current)
    WHERE review_status = 'APPROVED' AND is_restricted = false AND is_current = true;

CREATE TABLE IF NOT EXISTS public.food_nutrients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id UUID NOT NULL REFERENCES public.knowledge_entries(id) ON DELETE CASCADE,
    nutrient_name TEXT NOT NULL,
    amount NUMERIC,
    unit TEXT NOT NULL,
    measurement_basis TEXT NOT NULL,
    source_id UUID NOT NULL REFERENCES public.sources(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.tags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT 'general'
);

CREATE TABLE IF NOT EXISTS public.entry_tags (
    entry_id UUID NOT NULL REFERENCES public.knowledge_entries(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
    PRIMARY KEY (entry_id, tag_id)
);

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id UUID NOT NULL REFERENCES public.knowledge_entries(id) ON DELETE CASCADE,
    entry_version INTEGER NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    embedding_model TEXT NOT NULL,
    embedding_dim INTEGER NOT NULL DEFAULT 768,
    embedding vector(768),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    UNIQUE (entry_id, entry_version, chunk_index, embedding_model)
);

CREATE TABLE IF NOT EXISTS public.catalog_tombstones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id UUID NOT NULL,
    version INTEGER NOT NULL,
    reason TEXT NOT NULL,
    removed_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 5. Consents, Health Reports, Markers & Interpretations
CREATE TABLE IF NOT EXISTS public.consents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK (scope IN ('report_processing', 'report_saved_history', 'contribution_submission', 'offline_draft_storage', 'replay_logging')),
    granted BOOLEAN NOT NULL,
    policy_version TEXT NOT NULL,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.rule_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version_tag TEXT NOT NULL UNIQUE,
    is_demo_only BOOLEAN NOT NULL DEFAULT true,
    clinical_approval_status TEXT NOT NULL DEFAULT 'UNAPPROVED_DEMO_ONLY',
    rules_payload JSONB NOT NULL,
    escalation_texts JSONB NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT false,
    created_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'EXTRACTING', 'NEEDS_VERIFICATION', 'VERIFIED', 'INTERPRETING', 'COMPLETE', 'FAILED', 'DELETING', 'DELETED')),
    source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'upload')),
    storage_object_key TEXT,
    processing_consent_id UUID REFERENCES public.consents(id),
    save_history_consent_id UUID REFERENCES public.consents(id),
    revision INTEGER NOT NULL DEFAULT 1,
    verified_revision INTEGER,
    expires_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.report_markers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id UUID NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1,
    marker_name TEXT NOT NULL,
    raw_value TEXT NOT NULL,
    comparator TEXT NOT NULL DEFAULT '=',
    numeric_value DOUBLE PRECISION,
    unit TEXT,
    report_ref_low DOUBLE PRECISION,
    report_ref_high DOUBLE PRECISION,
    report_ref_text TEXT,
    extraction_confidence DOUBLE PRECISION,
    user_verified BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.interpretations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id UUID NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    verified_revision INTEGER NOT NULL,
    rule_version_id UUID NOT NULL REFERENCES public.rule_versions(id),
    deterministic_results JSONB NOT NULL,
    escalation_level TEXT NOT NULL CHECK (escalation_level IN ('NONE', 'ABNORMAL_REFERRAL', 'CRITICAL_FIXED')),
    escalation_message TEXT,
    ai_explanation TEXT,
    ai_provider TEXT,
    ai_model TEXT,
    is_current BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 6. Contributions, Corrections, Reviews & Simulated Benefit Ledger
CREATE TABLE IF NOT EXISTS public.contributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    submitter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    knowledge_holder_name TEXT,
    is_facilitated BOOLEAN NOT NULL DEFAULT false,
    attribution_choice TEXT NOT NULL CHECK (attribution_choice IN ('individual', 'community', 'anonymous')),
    consent_id UUID NOT NULL REFERENCES public.consents(id),
    title TEXT NOT NULL,
    local_names JSONB NOT NULL DEFAULT '[]'::jsonb,
    language TEXT NOT NULL DEFAULT 'en',
    region TEXT,
    community TEXT,
    season TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('food_composition', 'recipe', 'cultural_practice')),
    description TEXT NOT NULL,
    preparation TEXT,
    media_object_key TEXT,
    voice_object_key TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'WITHDRAWN')),
    is_restricted BOOLEAN NOT NULL DEFAULT false,
    published_entry_id UUID REFERENCES public.knowledge_entries(id),
    reviewer_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    withdrawn_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.correction_suggestions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id UUID NOT NULL REFERENCES public.knowledge_entries(id) ON DELETE CASCADE,
    submitter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    suggested_field TEXT NOT NULL,
    suggested_value TEXT NOT NULL,
    rationale TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
    reviewer_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.review_decisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contribution_id UUID NOT NULL REFERENCES public.contributions(id) ON DELETE CASCADE,
    reviewer_id UUID NOT NULL REFERENCES public.profiles(id),
    decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'RESTRICTED')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.benefit_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contributor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    contribution_id UUID NOT NULL REFERENCES public.contributions(id) ON DELETE CASCADE,
    credit_amount INTEGER NOT NULL CHECK (credit_amount > 0),
    is_simulated BOOLEAN NOT NULL DEFAULT true,
    note TEXT NOT NULL DEFAULT 'Simulated community recognition credit (no monetary payout)',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    UNIQUE (contribution_id)
);

-- 7. Q&A Answers, Feedback, Routing Config, Jobs, Outbox & Audit
CREATE TABLE IF NOT EXISTS public.qa_answers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    session_id TEXT,
    question TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    status TEXT NOT NULL CHECK (status IN ('answered', 'no_context', 'refused', 'unavailable')),
    answer_text TEXT,
    citations JSONB NOT NULL DEFAULT '[]'::jsonb,
    provider TEXT,
    model TEXT,
    request_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.qa_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    answer_id UUID NOT NULL REFERENCES public.qa_answers(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    helpful BOOLEAN,
    flagged_unsafe_or_wrong BOOLEAN NOT NULL DEFAULT false,
    comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.routing_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version INTEGER NOT NULL UNIQUE,
    english_route JSONB NOT NULL,
    indic_route JSONB NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT false,
    updated_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    job_type TEXT NOT NULL CHECK (job_type IN ('report_extract', 'report_interpret', 'report_delete', 'catalog_index', 'catalog_withdraw')),
    target_id UUID NOT NULL,
    expected_revision INTEGER,
    idempotency_key TEXT,
    payload_hash TEXT,
    status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    lease_expires_at TIMESTAMPTZ,
    error_code TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    UNIQUE (owner_id, job_type, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    aggregate_id UUID NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    outcome TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 8. Enable Row Level Security (RLS) on ALL public tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trusted_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_nutrients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entry_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interpretations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.correction_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.benefit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routing_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

-- 9. RLS Policies

-- Profiles: users can read/update their own profile (no role column exists on profiles!)
CREATE POLICY profiles_self_select ON public.profiles
    FOR SELECT USING (auth.uid() = id);
CREATE POLICY profiles_self_insert ON public.profiles
    FOR INSERT WITH CHECK (auth.uid() = id);
CREATE POLICY profiles_self_update ON public.profiles
    FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- Trusted roles: users can see their own roles; only admins can manage
CREATE POLICY trusted_roles_select ON public.trusted_roles
    FOR SELECT USING (auth.uid() = user_id OR public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]));
CREATE POLICY trusted_roles_admin_write ON public.trusted_roles
    FOR ALL USING (public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]))
    WITH CHECK (public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]));

-- Catalog: public/guest can ONLY see permitted, approved, unrestricted, current entries
CREATE POLICY sources_public_select ON public.sources
    FOR SELECT USING (permission_status = 'permitted' OR public.has_trusted_role(auth.uid(), ARRAY['reviewer'::app_role, 'admin'::app_role]));

CREATE POLICY ke_public_select ON public.knowledge_entries
    FOR SELECT USING (
        (
            review_status = 'APPROVED'
            AND is_restricted = false
            AND is_current = true
            AND EXISTS (
                SELECT 1 FROM public.sources s
                WHERE s.id = source_id AND s.permission_status = 'permitted'
            )
        )
        OR created_by = auth.uid()
        OR public.has_trusted_role(auth.uid(), ARRAY['reviewer'::app_role, 'admin'::app_role])
    );

CREATE POLICY nutrients_public_select ON public.food_nutrients
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.knowledge_entries ke
            JOIN public.sources s ON s.id = ke.source_id
            WHERE ke.id = entry_id
              AND ke.review_status = 'APPROVED'
              AND ke.is_restricted = false
              AND ke.is_current = true
              AND s.permission_status = 'permitted'
        )
        OR public.has_trusted_role(auth.uid(), ARRAY['reviewer'::app_role, 'admin'::app_role])
    );

CREATE POLICY tags_public_select ON public.tags FOR SELECT USING (true);
CREATE POLICY entry_tags_public_select ON public.entry_tags FOR SELECT USING (true);

CREATE POLICY chunks_public_select ON public.knowledge_chunks
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.knowledge_entries ke
            JOIN public.sources s ON s.id = ke.source_id
            WHERE ke.id = entry_id
              AND ke.version = entry_version
              AND ke.review_status = 'APPROVED'
              AND ke.is_restricted = false
              AND ke.is_current = true
              AND s.permission_status = 'permitted'
        )
    );

CREATE POLICY tombstones_public_select ON public.catalog_tombstones FOR SELECT USING (true);

-- Consents & Health Reports: STRICTLY OWNER-ONLY (Admins/Reviewers do NOT get access!)
CREATE POLICY consents_owner_all ON public.consents
    FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY reports_owner_all ON public.reports
    FOR ALL USING (auth.uid() = owner_id AND deleted_at IS NULL) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY report_markers_owner_all ON public.report_markers
    FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY interpretations_owner_all ON public.interpretations
    FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

-- Jobs: Owner-only for user jobs; admin cannot read report jobs of other users
CREATE POLICY jobs_owner_select ON public.jobs
    FOR SELECT USING (auth.uid() = owner_id);

-- Contributions: Owner or reviewer/admin
CREATE POLICY contributions_select ON public.contributions
    FOR SELECT USING (auth.uid() = submitter_id OR public.has_trusted_role(auth.uid(), ARRAY['reviewer'::app_role, 'admin'::app_role]));
CREATE POLICY contributions_owner_insert ON public.contributions
    FOR INSERT WITH CHECK (auth.uid() = submitter_id);
CREATE POLICY contributions_owner_update ON public.contributions
    FOR UPDATE USING (auth.uid() = submitter_id);

-- Benefit Ledger: Owner or admin
CREATE POLICY benefit_ledger_select ON public.benefit_ledger
    FOR SELECT USING (auth.uid() = contributor_id OR public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]));

-- Rule versions: public read for active rules, admin write
CREATE POLICY rule_versions_select ON public.rule_versions
    FOR SELECT USING (is_active = true OR public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]));

-- Audit events: admin only
CREATE POLICY audit_events_admin_select ON public.audit_events
    FOR SELECT USING (public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]));

-- 10. Private Storage Buckets
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('private-reports', 'private-reports', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
    ('community-media', 'community-media', false, 10485760, ARRAY['image/jpeg', 'image/png', 'audio/webm', 'audio/mpeg', 'audio/wav', 'audio/ogg'])
ON CONFLICT (id) DO NOTHING;

-- Storage RLS: owner folder prefix <user_id>/...
CREATE POLICY private_reports_owner_access ON storage.objects
    FOR ALL USING (
        bucket_id = 'private-reports'
        AND auth.uid()::text = (storage.foldername(name))[1]
    )
    WITH CHECK (
        bucket_id = 'private-reports'
        AND auth.uid()::text = (storage.foldername(name))[1]
    );

CREATE POLICY community_media_owner_access ON storage.objects
    FOR ALL USING (
        bucket_id = 'community-media'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR public.has_trusted_role(auth.uid(), ARRAY['reviewer'::app_role, 'admin'::app_role])
        )
    )
    WITH CHECK (
        bucket_id = 'community-media'
        AND auth.uid()::text = (storage.foldername(name))[1]
    );
