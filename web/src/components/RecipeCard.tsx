import { useState } from 'react'
import { Bookmark, Heart, MapPin, Sprout, Languages, ArrowRight } from 'lucide-react'
import { API_BASE } from '../lib/api'
import type { RecipeItem } from '../types'

export default function RecipeCard({
  recipe,
  liked = false,
  saved = false,
  likeCount,
  onToggleLike,
  onToggleSave,
  onView,
}: {
  recipe: RecipeItem
  liked?: boolean
  saved?: boolean
  likeCount?: number
  onToggleLike?: (id: string) => void
  onToggleSave?: (id: string) => void
  onView: (recipe: RecipeItem) => void
}) {
  const [imgError, setImgError] = useState(false)
  const hasImage = Boolean(recipe.media_attachments?.image) && !imgError
  const displayLikes = likeCount ?? recipe.like_count ?? 0

  const provenanceLabel = recipe.is_synthetic_demo
    ? 'Demo Reference'
    : recipe.source_citation?.toLowerCase().includes('community')
      ? 'Community Knowledge'
      : 'Reference Data'

  return (
    <article className="group flex h-full flex-col justify-between overflow-hidden rounded-[18px] border border-[var(--border-color)] bg-[var(--bg-card)] shadow-sm transition-all duration-200 hover:border-[var(--brand-forest)]/40 hover:shadow-md">
      <div>
        <div className="relative h-40 w-full overflow-hidden bg-[var(--bg-sage)]">
          {hasImage ? (
            <img
              src={`${API_BASE}/foods/${recipe.id}/media/image`}
              alt={recipe.title}
              onError={() => setImgError(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[var(--bg-sage)] to-[var(--bg-muted)] px-4 text-center">
              <div className="rounded-full bg-[var(--bg-card)]/80 p-3 text-[var(--brand-forest)] shadow-xs">
                <Sprout className="h-6 w-6" />
              </div>
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                {recipe.region || 'Traditional Food Heritage'}
              </span>
            </div>
          )}
          <span
            className={`absolute top-3 left-3 rounded-full px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-sm ${
              recipe.is_synthetic_demo
                ? 'bg-amber-100/90 text-[#8A5A12] dark:bg-amber-950/85 dark:text-amber-200'
                : 'bg-[var(--bg-card)]/90 text-[var(--brand-forest)]'
            }`}
          >
            {provenanceLabel}
          </span>
        </div>

        <div className="p-5 space-y-2.5">
          <div>
            <h3 className="text-[17px] font-bold leading-snug text-[var(--text-primary)]">
              {recipe.title}
            </h3>
            {recipe.local_names && recipe.local_names.length > 0 && (
              <p className="mt-0.5 text-xs font-medium text-[var(--accent-terracotta)]">
                {recipe.local_names.join(' • ')}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
            {recipe.region && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                {recipe.region}
              </span>
            )}
            {recipe.language && (
              <span className="inline-flex items-center gap-1">
                <Languages className="h-3.5 w-3.5" />
                {recipe.language}
              </span>
            )}
          </div>

          <p className="line-clamp-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            {recipe.summary}
          </p>
        </div>
      </div>

      <div className="border-t border-[var(--border-color)] px-5 py-3 flex items-center justify-between gap-2 bg-[var(--bg-card)]">
        <div className="flex items-center gap-1.5">
          {onToggleLike && (
            <button
              type="button"
              onClick={() => onToggleLike(recipe.id)}
              aria-label={`Like ${recipe.title}`}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-2.5 text-xs font-medium transition-colors ${
                liked
                  ? 'border-[#BD6848]/40 bg-[#BD6848]/10 text-[#BD6848]'
                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
              <span>{displayLikes}</span>
            </button>
          )}
          {onToggleSave && (
            <button
              type="button"
              onClick={() => onToggleSave(recipe.id)}
              aria-label={saved ? `Remove ${recipe.title} from saved` : `Save ${recipe.title}`}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border px-2.5 text-xs font-medium transition-colors ${
                saved
                  ? 'border-[var(--brand-forest)]/40 bg-[var(--bg-sage)] text-[var(--brand-forest)]'
                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} />
              <span className="hidden sm:inline">{saved ? 'Saved' : 'Save'}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => onView(recipe)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[var(--brand-forest-btn)] px-3.5 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-forest-hover)]"
        >
          <span>View Recipe</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </article>
  )
}
