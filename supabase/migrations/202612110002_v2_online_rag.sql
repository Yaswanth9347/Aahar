-- ==============================================================================
-- Ahara v2.0 Migration: Online-only RAG, Likes/Saves, Role Requests, Media
-- ==============================================================================

-- 1. Extend knowledge_entries & contributions for ELR-1000 recipe fields & media
ALTER TABLE public.knowledge_entries
    ADD COLUMN IF NOT EXISTS ingredients JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS method TEXT,
    ADD COLUMN IF NOT EXISTS media_attachments JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.contributions
    ADD COLUMN IF NOT EXISTS ingredients JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS method TEXT;

-- 2. Recipe Likes & Personal Saved Recipes
CREATE TABLE IF NOT EXISTS public.recipe_likes (
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL REFERENCES public.knowledge_entries(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    PRIMARY KEY (user_id, entry_id)
);

CREATE TABLE IF NOT EXISTS public.saved_recipes (
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL REFERENCES public.knowledge_entries(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    PRIMARY KEY (user_id, entry_id)
);

-- 3. Role Verification Requests (for Tribal Community / Admin without invite code)
CREATE TABLE IF NOT EXISTS public.role_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    requested_role app_role NOT NULL CHECK (requested_role IN ('contributor', 'admin')),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

-- 4. RLS for new tables
ALTER TABLE public.recipe_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY recipe_likes_owner ON public.recipe_likes
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY saved_recipes_owner ON public.saved_recipes
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY role_requests_select ON public.role_requests
    FOR SELECT USING (auth.uid() = user_id OR public.has_trusted_role(auth.uid(), ARRAY['admin'::app_role]));
CREATE POLICY role_requests_insert ON public.role_requests
    FOR INSERT WITH CHECK (auth.uid() = user_id);
