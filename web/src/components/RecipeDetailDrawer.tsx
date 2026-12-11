import { useEffect, useRef, useState } from 'react'
import { Bookmark, Heart, Info, Languages, MapPin, Sprout, Volume2, X } from 'lucide-react'
import { API_BASE } from '../lib/api'
import type { RecipeItem } from '../types'

export default function RecipeDetailDrawer({
  recipe,
  liked = false,
  saved = false,
  likeCount,
  onToggleLike,
  onToggleSave,
  onClose,
}: {
  recipe: RecipeItem | null
  liked?: boolean
  saved?: boolean
  likeCount?: number
  onToggleLike?: (id: string) => void
  onToggleSave?: (id: string) => void
  onClose: () => void
}) {
  const [imgError, setImgError] = useState(false)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    setImgError(false)
  }, [recipe?.id])

  useEffect(() => {
    if (!recipe) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeBtnRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
      previousFocusRef.current?.focus?.()
    }
  }, [recipe, onClose])

  if (!recipe) return null

  const hasImage = Boolean(recipe.media_attachments?.image) && !imgError
  const hasAudio = Boolean(recipe.media_attachments?.audio)
  const prepText = recipe.method || recipe.preparation_context
  const displayLikes = likeCount ?? recipe.like_count ?? 0

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-recipe-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="glass-surface flex h-full w-full max-w-[780px] flex-col border-l border-[var(--border-color)] transition-transform duration-200">
        {/* Sticky Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-color)] px-6 py-4">
          <div>
            <h2 id="drawer-recipe-title" className="text-xl font-bold text-[var(--text-primary)]">
              {recipe.title}
            </h2>
            {recipe.local_names && recipe.local_names.length > 0 && (
              <p className="mt-0.5 text-sm font-medium text-[var(--accent-terracotta)]">
                {recipe.local_names.join(' • ')}
              </p>
            )}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close recipe details"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {hasImage ? (
            <img
              src={`${API_BASE}/foods/${recipe.id}/media/image`}
              alt={recipe.title}
              onError={() => setImgError(true)}
              className="max-h-72 w-full rounded-2xl border border-[var(--border-color)] object-cover"
            />
          ) : (
            <div className="flex h-44 w-full items-center justify-center rounded-2xl border border-[var(--border-color)] bg-[var(--bg-sage)] text-[var(--brand-forest)]">
              <div className="flex flex-col items-center gap-2">
                <Sprout className="h-8 w-8" />
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Traditional Food Knowledge Entry
                </span>
              </div>
            </div>
          )}

          {/* Metadata pills */}
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-sage)] px-3 py-1 font-medium text-[var(--brand-forest)]">
              <MapPin className="h-3.5 w-3.5" />
              Region: {recipe.region || 'India'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-muted)] px-3 py-1 font-medium text-[var(--text-primary)]">
              <Languages className="h-3.5 w-3.5" />
              Language: {recipe.language || 'English'}
            </span>
            <span className="rounded-full border border-[var(--border-color)] px-3 py-1 font-medium text-[var(--text-secondary)]">
              Category: {recipe.kind.replace('_', ' ')}
            </span>
            {recipe.is_synthetic_demo && (
              <span className="rounded-full bg-amber-100 px-3 py-1 font-medium text-[#8A5A12] dark:bg-amber-950/70 dark:text-amber-200">
                Educational Demonstration Data
              </span>
            )}
          </div>

          {/* Cultural Summary */}
          <section className="space-y-2">
            <h3 className="text-base font-bold text-[var(--text-primary)]">Cultural Context &amp; Summary</h3>
            <p className="text-sm leading-relaxed text-[var(--text-primary)]">{recipe.summary}</p>
          </section>

          {/* Ingredients */}
          {recipe.ingredients && recipe.ingredients.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-base font-bold text-[var(--text-primary)]">Ingredients</h3>
              <ul className="grid gap-2 sm:grid-cols-2">
                {recipe.ingredients.map((ing, i) => (
                  <li
                    key={i}
                    className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-app)] px-3.5 py-2 text-sm text-[var(--text-primary)]"
                  >
                    {ing}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Preparation Method */}
          {prepText && (
            <section className="space-y-2">
              <h3 className="text-base font-bold text-[var(--text-primary)]">Preparation Method</h3>
              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4 text-sm leading-relaxed text-[var(--text-primary)] whitespace-pre-line">
                {prepText}
              </div>
            </section>
          )}

          {/* Voice Recording Playback */}
          {hasAudio && (
            <section className="space-y-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-sage)]/50 p-4">
              <h3 className="inline-flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                <Volume2 className="h-4 w-4 text-[var(--brand-forest)]" />
                Contributor Voice Recording
              </h3>
              <audio controls src={`${API_BASE}/foods/${recipe.id}/media/audio`} className="w-full" />
            </section>
          )}

          {/* Attribution & Source */}
          <section className="space-y-1.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4 text-xs text-[var(--text-secondary)]">
            <p><strong className="text-[var(--text-primary)]">Contributor Attribution:</strong> {recipe.attribution}</p>
            <p><strong className="text-[var(--text-primary)]">Source Reference:</strong> {recipe.source_citation || recipe.attribution}</p>
            {recipe.source_license && (
              <p><strong className="text-[var(--text-primary)]">License:</strong> {recipe.source_license}</p>
            )}
          </section>

          {/* Educational Disclaimer */}
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#D5A443]/40 bg-[#D5A443]/10 p-4 text-xs text-[var(--text-primary)]">
            <Info className="h-4 w-4 shrink-0 text-[#B7791F] mt-0.5" />
            <p>
              <strong>Educational &amp; Cultural Knowledge Only:</strong> Traditional food practices shared here celebrate cultural heritage and nutrition education. They are not medical diagnoses, prescriptions, or treatments.
            </p>
          </div>
        </div>

        {/* Sticky Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-color)] px-6 py-4 bg-[var(--bg-card)]">
          <div className="flex items-center gap-2">
            {onToggleLike && (
              <button
                type="button"
                onClick={() => onToggleLike(recipe.id)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border px-4 text-sm font-medium transition-colors ${
                  liked
                    ? 'border-[#BD6848]/40 bg-[#BD6848]/10 text-[#BD6848]'
                    : 'border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'
                }`}
              >
                <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
                <span>Like ({displayLikes})</span>
              </button>
            )}
            {onToggleSave && (
              <button
                type="button"
                onClick={() => onToggleSave(recipe.id)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border px-4 text-sm font-medium transition-colors ${
                  saved
                    ? 'border-[var(--brand-forest)]/40 bg-[var(--bg-sage)] text-[var(--brand-forest)]'
                    : 'border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'
                }`}
              >
                <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} />
                <span>{saved ? 'Saved in Collection' : 'Save Recipe'}</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
