import { useState } from 'react'
import { BookOpen, RefreshCw, RotateCcw, Send, Sparkles, ShieldAlert } from 'lucide-react'
import { apiFetch } from '../lib/api'
import MarkdownView from '../components/MarkdownView'
import RecipeCard from '../components/RecipeCard'
import RecipeDetailDrawer from '../components/RecipeDetailDrawer'
import type { RecipeItem } from '../types'

const SUGGESTED_QUESTIONS = [
  'What are traditional foods made with ragi?',
  'Show me regional recipes from Assam.',
  'Tell me about traditional millet preparations.',
  'Explore traditional uses of moringa leaves.',
]

interface Citation {
  entry_id: string
  source_id: string
  entry_version: number
  title: string
  source_citation: string
  is_synthetic_demo?: boolean
}

export default function AskAAharPage({
  token,
  savedIds,
  likedIds,
  likeCounts,
  onToggleLike,
  onToggleSave,
}: {
  token: string
  savedIds: Set<string>
  likedIds: Set<string>
  likeCounts: Record<string, number>
  onToggleLike: (id: string) => void
  onToggleSave: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [answer, setAnswer] = useState<string | null>(null)
  const [citations, setCitations] = useState<Citation[]>([])
  const [recipes, setRecipes] = useState<RecipeItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeItem | null>(null)

  async function runQuery(textToAsk: string) {
    const clean = textToAsk.trim()
    if (clean.length < 2) return
    setQuery(clean)
    setSubmittedQuery(clean)
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetch<{
        status: string
        answer: string
        citations: Citation[]
        recipes: RecipeItem[]
      }>('/rag/discover', {
        method: 'POST',
        token,
        body: JSON.stringify({ query: clean, language: 'en' }),
      })
      setStatus(res.status)
      setAnswer(res.answer)
      setCitations(res.citations || [])
      setRecipes(res.recipes || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Ask Aahar right now.')
    } finally {
      setLoading(false)
    }
  }

  function handleReset() {
    setQuery('')
    setSubmittedQuery(null)
    setStatus(null)
    setAnswer(null)
    setCitations([])
    setRecipes([])
    setError(null)
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
            Ask Aahar
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Ask questions about regional Indian foods, preparation methods, and cultural heritage. Answers are grounded strictly in verified library records.
          </p>
        </div>
        {(answer || error) && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            New Question
          </button>
        )}
      </div>

      {/* Welcome & Suggested Questions */}
      {!submittedQuery && (
        <div className="glass-surface rounded-[20px] p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-[var(--bg-sage)] p-2.5 text-[var(--brand-forest)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text-primary)]">
                Welcome to Ask Aahar
              </h3>
              <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                Each question is answered independently using our approved food knowledge base. Try one of these questions or type your own below:
              </p>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => runQuery(q)}
                className="min-h-[44px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-app)] px-4 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--brand-forest)] hover:bg-[var(--bg-sage)]/50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Query Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          runQuery(query)
        }}
        className="glass-surface rounded-[20px] p-4 space-y-3"
      >
        <label htmlFor="ask-aahar-input" className="sr-only">
          Ask a question about traditional food knowledge
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="ask-aahar-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask about a regional food, ingredient, or traditional preparation..."
            className="min-h-[44px] flex-1 rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-4 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || query.trim().length < 2}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span>{loading ? 'Searching...' : 'Ask Aahar'}</span>
          </button>
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          Educational food information only — Aahar does not diagnose, prescribe, or replace medical care.
        </p>
      </form>

      {/* Loading Skeleton */}
      {loading && (
        <div className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6 space-y-3 animate-pulse">
          <div className="h-4 w-1/3 rounded bg-[var(--bg-muted)]" />
          <div className="h-4 w-full rounded bg-[var(--bg-muted)]" />
          <div className="h-4 w-5/6 rounded bg-[var(--bg-muted)]" />
        </div>
      )}

      {/* Error State */}
      {error && !loading && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-[#B42318] dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => submittedQuery && runQuery(submittedQuery)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] bg-[#B42318] px-4 text-xs font-semibold text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Answer Bubble + Citations + Supporting Recipes */}
      {!loading && answer && (
        <div className="space-y-6">
          {submittedQuery && (
            <div className="flex justify-end">
              <div className="max-w-xl rounded-2xl rounded-tr-sm bg-[var(--brand-forest)] px-4 py-3 text-sm font-medium text-white">
                {submittedQuery}
              </div>
            </div>
          )}

          <div
            className={`rounded-[20px] border p-6 space-y-4 ${
              status === 'refused'
                ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30'
                : 'border-[var(--border-color)] bg-[var(--bg-card)]'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--brand-forest)]">
              {status === 'refused' ? (
                <>
                  <ShieldAlert className="h-4 w-4 text-[#B7791F]" />
                  <span className="text-[#B7791F]">Safety Guidance</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Aahar Response</span>
                </>
              )}
            </div>

            <MarkdownView content={answer} />

            {citations.length > 0 && (
              <div className="border-t border-[var(--border-color)] pt-4 space-y-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                  <BookOpen className="h-3.5 w-3.5" />
                  Source References
                </p>
                <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                  {citations.map((c, idx) => (
                    <li key={`${c.entry_id}-${idx}`} className="rounded-lg bg-[var(--bg-app)] px-3 py-2">
                      <strong className="text-[var(--text-primary)]">{c.title}</strong> — {c.source_citation}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {recipes.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                Supporting Recipes &amp; Knowledge ({recipes.length})
              </h3>
              <div className="grid gap-5 sm:grid-cols-2">
                {recipes.map((r) => (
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
            </div>
          )}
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
