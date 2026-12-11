import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookHeart, Compass, Search } from 'lucide-react'
import RecipeCard from '../components/RecipeCard'
import RecipeDetailDrawer from '../components/RecipeDetailDrawer'
import type { RecipeItem } from '../types'

export default function SavedRecipesPage({
  savedRecipes,
  likedIds,
  likeCounts,
  onToggleLike,
  onToggleSave,
}: {
  savedRecipes: RecipeItem[]
  likedIds: Set<string>
  likeCounts: Record<string, number>
  onToggleLike: (id: string) => void
  onToggleSave: (id: string) => void
}) {
  const [search, setSearch] = useState('')
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeItem | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return savedRecipes
    return savedRecipes.filter((r) =>
      `${r.title} ${(r.local_names || []).join(' ')} ${r.region || ''} ${r.summary}`.toLowerCase().includes(q),
    )
  }, [savedRecipes, search])

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
            My Recipe Collection
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {savedRecipes.length} {savedRecipes.length === 1 ? 'recipe' : 'recipes'} saved to your personal collection.
          </p>
        </div>

        {savedRecipes.length > 0 && (
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your collection..."
              aria-label="Search saved recipes"
              className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] pl-10 pr-3 text-sm text-[var(--text-primary)]"
            />
          </div>
        )}
      </div>

      {savedRecipes.length === 0 ? (
        <div className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-12 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--bg-sage)] text-[var(--brand-forest)]">
            <BookHeart className="h-7 w-7" />
          </div>
          <p className="mx-auto max-w-md text-base font-medium text-[var(--text-primary)]">
            Your recipe collection starts here. Explore traditional foods and save the recipes you love.
          </p>
          <Link
            to="/explore"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)]"
          >
            <Compass className="h-4 w-4" />
            Explore Recipes
          </Link>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">
          No saved recipes match "{search}".
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((r) => (
            <RecipeCard
              key={r.id}
              recipe={r}
              liked={likedIds.has(r.id)}
              saved={true}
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
        saved={selectedRecipe ? savedRecipes.some((s) => s.id === selectedRecipe.id) : false}
        likeCount={selectedRecipe ? (likeCounts[selectedRecipe.id] ?? selectedRecipe.like_count ?? 0) : 0}
        onToggleLike={onToggleLike}
        onToggleSave={onToggleSave}
        onClose={() => setSelectedRecipe(null)}
      />
    </div>
  )
}
