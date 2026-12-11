import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Filter, RefreshCw, Search, Sparkles, Sprout, X } from 'lucide-react'
import { apiFetch } from '../lib/api'
import RecipeCard from '../components/RecipeCard'
import RecipeDetailDrawer from '../components/RecipeDetailDrawer'
import type { RecipeItem } from '../types'

export default function ExploreRecipesPage({
  recipes,
  savedIds,
  likedIds,
  likeCounts,
  loading,
  error,
  onRetry,
  onToggleLike,
  onToggleSave,
}: {
  recipes: RecipeItem[]
  savedIds: Set<string>
  likedIds: Set<string>
  likeCounts: Record<string, number>
  loading: boolean
  error: string | null
  onRetry: () => void
  onToggleLike: (id: string) => void
  onToggleSave: (id: string) => void
}) {
  const [search, setSearch] = useState('')
  const [regionFilter, setRegionFilter] = useState('')
  const [languageFilter, setLanguageFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeItem | null>(null)

  const regions = useMemo(
    () => Array.from(new Set(recipes.map((r) => r.region).filter(Boolean) as string[])).sort(),
    [recipes],
  )
  const languages = useMemo(
    () => Array.from(new Set(recipes.map((r) => r.language).filter(Boolean))).sort(),
    [recipes],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return recipes.filter((r) => {
      if (regionFilter && r.region !== regionFilter) return false
      if (languageFilter && r.language !== languageFilter) return false
      if (categoryFilter && r.kind !== categoryFilter) return false
      if (!q) return true
      const hay = `${r.title} ${(r.local_names || []).join(' ')} ${r.region || ''} ${r.summary} ${(r.ingredients || []).join(' ')}`.toLowerCase()
      return hay.includes(q)
    })
  }, [recipes, search, regionFilter, languageFilter, categoryFilter])

  useEffect(() => {
    if (selectedRecipe) {
      const updated = recipes.find((r) => r.id === selectedRecipe.id)
      if (updated) setSelectedRecipe(updated)
    }
  }, [recipes, selectedRecipe])

  const hasFilters = Boolean(search || regionFilter || languageFilter || categoryFilter)

  return (
    <div className="space-y-6">
      {/* Compact Organic Wellness Hero (Botanical Glass) */}
      <section className="glass-surface rounded-[20px] p-6 sm:p-8">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div className="max-w-2xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-[var(--bg-sage)] px-3 py-1 text-xs font-semibold text-[var(--brand-forest)]">
              <Sprout className="h-3.5 w-3.5" />
              <span>Indigenous &amp; Regional Knowledge</span>
            </div>
            <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
              Traditional Food Discovery
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Explore regional recipes, fermented foods, and documented cultural practices shared with proper attribution.
            </p>
          </div>
          <Link
            to="/ask"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[12px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-forest-hover)]"
          >
            <Sparkles className="h-4 w-4" />
            <span>Ask Aahar Assistant</span>
          </Link>
        </div>
      </section>

      {/* Floating Search & Filters (Glass Surface) */}
      <section className="glass-surface rounded-[18px] p-4 space-y-3">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search recipes, local names, or ingredients..."
              aria-label="Search recipes"
              className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] pl-10 pr-3 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
            />
          </div>

          <select
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
            aria-label="Filter by region"
            className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm text-[var(--text-primary)]"
          >
            <option value="">All Regions</option>
            {regions.map((reg) => (
              <option key={reg} value={reg}>{reg}</option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm text-[var(--text-primary)]"
          >
            <option value="">All Categories</option>
            <option value="recipe">Recipes</option>
            <option value="cultural_practice">Cultural Practices</option>
            <option value="food_composition">Food Composition</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Filter className="h-3.5 w-3.5" />
              Showing <strong className="text-[var(--text-primary)]">{filtered.length}</strong> of {recipes.length} recipes
            </span>
            {languages.length > 0 && (
              <select
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
                aria-label="Filter by language"
                className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-app)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value="">All Languages</option>
                {languages.map((lang) => (
                  <option key={lang} value={lang}>{lang}</option>
                ))}
              </select>
            )}
          </div>
          {hasFilters && (
            <button
              type="button"
              onClick={() => { setSearch(''); setRegionFilter(''); setLanguageFilter(''); setCategoryFilter('') }}
              className="inline-flex items-center gap-1 font-medium text-[var(--accent-terracotta)] hover:underline"
            >
              <X className="h-3.5 w-3.5" />
              Clear filters
            </button>
          )}
        </div>
      </section>

      {/* Error State */}
      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-[#B42318] dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          <span>We could not load recipes right now. Please try again.</span>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[#B42318] px-4 text-xs font-semibold text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeletons */}
      {loading && recipes.length === 0 ? (
        <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-80 animate-pulse rounded-[18px] border border-[var(--border-color)] bg-[var(--bg-card)] p-5 space-y-4">
              <div className="h-32 rounded-xl bg-[var(--bg-muted)]" />
              <div className="h-5 w-2/3 rounded bg-[var(--bg-muted)]" />
              <div className="h-4 w-full rounded bg-[var(--bg-muted)]" />
              <div className="h-4 w-4/5 rounded bg-[var(--bg-muted)]" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-10 text-center space-y-3">
          <Sprout className="mx-auto h-10 w-10 text-[var(--text-secondary)]" />
          <h3 className="text-lg font-bold text-[var(--text-primary)]">No matching recipes found</h3>
          <p className="text-sm text-[var(--text-secondary)]">
            Try clearing your filters or searching with another ingredient or region.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((r) => (
            <RecipeCard
              key={r.id}
              recipe={r}
              liked={likedIds.has(r.id)}
              saved={savedIds.has(r.id)}
              likeCount={likeCounts[r.id] ?? r.like_count ?? 0}
              onToggleLike={onToggleLike}
              onToggleSave={onToggleSave}
              onView={setSelectedRecipe}
            />
          ))}
        </div>
      )}

      <RecipeDetailDrawer
        recipe={selectedRecipe}
        liked={selectedRecipe ? likedIds.has(selectedRecipe.id) : false}
        saved={selectedRecipe ? savedIds.has(selectedRecipe.id) : false}
        likeCount={selectedRecipe ? (likeCounts[selectedRecipe.id] ?? selectedRecipe.like_count ?? 0) : 0}
        onToggleLike={onToggleLike}
        onToggleSave={onToggleSave}
        onClose={() => setSelectedRecipe(null)}
      />
    </div>
  )
}
