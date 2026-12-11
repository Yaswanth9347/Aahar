import { useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  MoreVertical,
  Search,
  ShieldCheck,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import { API_BASE, apiFetch } from '../lib/api'
import ConfirmDialog from '../components/ConfirmDialog'
import type { AuditEvent, PendingContribution, RecipeItem } from '../types'

const EVENT_LABELS: Record<string, string> = {
  recipe_deleted: 'Recipe deleted',
  contribution_withdrawn: 'Contribution withdrawn',
  contribution_reviewed: 'Contribution reviewed',
  contribution_submitted: 'Contribution submitted',
  report_interpreted: 'Report interpreted',
  report_manual_created: 'Report created',
  report_upload_queued: 'Report upload queued',
  report_deleted: 'Report deleted',
  user_registered: 'User registered',
}

export default function AdminModulePage({
  token,
  onCatalogChanged,
}: {
  token: string
  onCatalogChanged?: () => void
}) {
  const [activeTab, setActiveTab] = useState<'kb' | 'pending' | 'audit'>('kb')
  const [recipes, setRecipes] = useState<RecipeItem[]>([])
  const [recipeSearch, setRecipeSearch] = useState('')
  const [regionFilter, setRegionFilter] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(12)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)

  const [pending, setPending] = useState<PendingContribution[]>([])
  const [audit, setAudit] = useState<AuditEvent[]>([])
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<RecipeItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [selectedPending, setSelectedPending] = useState<PendingContribution | null>(null)
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null)
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function loadAll() {
    setError(null)
    try {
      const [cat, rev, aud] = await Promise.all([
        apiFetch<{ items: RecipeItem[] }>('/foods?limit=100', { token }),
        apiFetch<{ contributions: PendingContribution[] }>('/admin/review', { token }),
        apiFetch<{ events: AuditEvent[] }>('/admin/audit', { token }),
      ])
      setRecipes(cat.items)
      setPending(rev.contributions)
      setAudit(aud.events)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access required')
    }
  }

  useEffect(() => {
    loadAll()
    const timer = setInterval(loadAll, 15000)
    const onFocus = () => loadAll()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [token])

  useEffect(() => {
    let imgUrl: string | null = null
    let audUrl: string | null = null
    setImagePreviewUrl(null)
    setAudioPreviewUrl(null)

    async function fetchBlobUrl(key: string): Promise<string | null> {
      try {
        const res = await fetch(`${API_BASE}/admin/media?key=${encodeURIComponent(key)}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) return null
        return URL.createObjectURL(await res.blob())
      } catch {
        return null
      }
    }

    if (selectedPending?.media_object_key) {
      fetchBlobUrl(selectedPending.media_object_key).then((u) => {
        imgUrl = u
        setImagePreviewUrl(u)
      })
    }
    if (selectedPending?.voice_object_key) {
      fetchBlobUrl(selectedPending.voice_object_key).then((u) => {
        audUrl = u
        setAudioPreviewUrl(u)
      })
    }

    return () => {
      if (imgUrl) URL.revokeObjectURL(imgUrl)
      if (audUrl) URL.revokeObjectURL(audUrl)
    }
  }, [selectedPending, token])

  useEffect(() => {
    if (!selectedPending) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedPending(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedPending])

  async function confirmDeleteRecipe() {
    if (!deleteTarget) return
    setDeleting(true)
    setMsg(null)
    try {
      await apiFetch(`/admin/recipes/${deleteTarget.id}?reason=Admin+removal`, { method: 'DELETE', token })
      setMsg(`"${deleteTarget.title}" removed from knowledge base and search index.`)
      setDeleteTarget(null)
      loadAll()
      onCatalogChanged?.()
    } finally {
      setDeleting(false)
    }
  }

  async function decideContrib(id: string, decision: 'APPROVED' | 'REJECTED') {
    await apiFetch('/admin/review', {
      method: 'POST',
      token,
      body: JSON.stringify({ contribution_id: id, decision }),
    })
    setSelectedPending(null)
    setMsg(`Contribution ${decision.toLowerCase()}.`)
    loadAll()
    onCatalogChanged?.()
  }

  const regions = useMemo(
    () => Array.from(new Set(recipes.map((r) => r.region).filter(Boolean) as string[])).sort(),
    [recipes],
  )

  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase()
    return recipes.filter((r) => {
      if (regionFilter && r.region !== regionFilter) return false
      if (!q) return true
      return (
        r.title.toLowerCase().includes(q) ||
        (r.region || '').toLowerCase().includes(q) ||
        (r.language || '').toLowerCase().includes(q)
      )
    })
  }, [recipes, recipeSearch, regionFilter])

  const shownRecipes = filteredRecipes.slice(0, visibleLimit)

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
          Moderation Workspace
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Manage published knowledge entries, review community submissions, and inspect system activity.
        </p>
      </div>

      {/* Compact Overview Cards (Real Data Only) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 flex items-center gap-3.5">
          <div className="rounded-xl bg-[var(--bg-sage)] p-2.5 text-[var(--brand-forest)]">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">Published Recipes</p>
            <p className="text-2xl font-extrabold text-[var(--text-primary)]">{recipes.length}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 flex items-center gap-3.5">
          <div className="rounded-xl bg-amber-100 p-2.5 text-[#B7791F] dark:bg-amber-950/60 dark:text-amber-300">
            <Clock className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">Pending Review</p>
            <p className="text-2xl font-extrabold text-[var(--text-primary)]">{pending.length}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 flex items-center gap-3.5">
          <div className="rounded-xl bg-[var(--bg-muted)] p-2.5 text-[var(--text-primary)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">Audit Events</p>
            <p className="text-2xl font-extrabold text-[var(--text-primary)]">{audit.length}</p>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-[#B42318] dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-xl border border-emerald-300 bg-[var(--bg-sage)] p-4 text-sm font-medium text-[var(--brand-forest)]">
          {msg}
        </div>
      )}

      {/* Accessible Moderation Tabs */}
      <div role="tablist" aria-label="Moderation sections" className="flex flex-wrap gap-2 border-b border-[var(--border-color)] pb-3">
        {[
          { id: 'kb', label: `Knowledge Base (${recipes.length})` },
          { id: 'pending', label: `Pending Review (${pending.length})` },
          { id: 'audit', label: `Audit Log (${audit.length})` },
        ].map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={activeTab === t.id}
            onClick={() => setActiveTab(t.id as typeof activeTab)}
            className={`min-h-[44px] rounded-[10px] px-4 text-sm font-semibold transition-all duration-150 ${
              activeTab === t.id
                ? 'bg-[var(--brand-forest-btn)] text-white shadow-xs'
                : 'bg-[var(--bg-card)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Knowledge Base Table */}
      {activeTab === 'kb' && (
        <section className="rounded-[18px] border border-[var(--border-color)] bg-[var(--bg-card)] p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]" />
              <input
                type="search"
                value={recipeSearch}
                onChange={(e) => { setRecipeSearch(e.target.value); setVisibleLimit(12) }}
                placeholder="Search recipes by name, region, or language..."
                className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] pl-10 pr-3 text-sm"
              />
            </div>
            <select
              value={regionFilter}
              onChange={(e) => { setRegionFilter(e.target.value); setVisibleLimit(12) }}
              aria-label="Filter by region"
              className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm"
            >
              <option value="">All Regions</option>
              {regions.map((reg) => (
                <option key={reg} value={reg}>{reg}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--bg-muted)] text-xs font-semibold text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-3">Recipe Name</th>
                  <th className="px-4 py-3">Region</th>
                  <th className="px-4 py-3">Language</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {shownRecipes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-[var(--text-secondary)]">
                      No matching recipes found.
                    </td>
                  </tr>
                ) : (
                  shownRecipes.map((r) => (
                    <tr key={r.id} className="hover:bg-[var(--bg-app)]/60">
                      <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">{r.title}</td>
                      <td className="px-4 py-3 text-[var(--text-secondary)]">{r.region || 'India'}</td>
                      <td className="px-4 py-3 text-[var(--text-secondary)]">{r.language}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-[var(--bg-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                          {r.kind.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right relative">
                        <button
                          type="button"
                          aria-label={`Actions for ${r.title}`}
                          onClick={() => setOpenMenuId((cur) => (cur === r.id ? null : r.id))}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-transparent hover:border-[var(--border-color)] hover:bg-[var(--bg-muted)]"
                        >
                          <MoreVertical className="h-4 w-4 text-[var(--text-secondary)]" />
                        </button>
                        {openMenuId === r.id && (
                          <div className="glass-surface absolute right-4 top-11 z-20 w-44 rounded-xl p-1.5 text-left shadow-lg">
                            <button
                              type="button"
                              onClick={() => { setOpenMenuId(null); setDeleteTarget(r) }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#B42318] hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete Recipe
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredRecipes.length > visibleLimit && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + 12)}
                className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
              >
                Show More ({filteredRecipes.length - visibleLimit} remaining)
              </button>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Pending Review */}
      {activeTab === 'pending' && (
        <section className="rounded-[18px] border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
          {pending.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-sage)] text-[var(--brand-forest)]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                You&apos;re all caught up. No community submissions are waiting for review.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
              <table className="w-full text-left text-sm">
                <thead className="bg-[var(--bg-muted)] text-xs font-semibold text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Recipe Title</th>
                    <th className="px-4 py-3">Region</th>
                    <th className="px-4 py-3">Language</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {pending.map((c) => (
                    <tr key={c.id} className="hover:bg-[var(--bg-app)]/60">
                      <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">{c.title}</td>
                      <td className="px-4 py-3 text-[var(--text-secondary)]">{c.region || 'India'}</td>
                      <td className="px-4 py-3 text-[var(--text-secondary)]">{c.language || '—'}</td>
                      <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">
                        {new Date(c.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedPending(c)}
                          className="min-h-[40px] rounded-[10px] bg-[var(--brand-forest-btn)] px-4 text-xs font-semibold text-white hover:bg-[var(--brand-forest-hover)]"
                        >
                          Inspect Submission
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Audit Log */}
      {activeTab === 'audit' && (
        <section className="rounded-[18px] border border-[var(--border-color)] bg-[var(--bg-card)] p-5 space-y-3">
          <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--bg-muted)] text-xs font-semibold text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-3">Activity</th>
                  <th className="px-4 py-3">Resource</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {audit.map((ev) => {
                  const isDestructive = ev.action === 'recipe_deleted' || ev.action === 'report_deleted'
                  const expanded = expandedAuditId === ev.id
                  return (
                    <>
                      <tr key={ev.id} className="hover:bg-[var(--bg-app)]/60">
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              isDestructive
                                ? 'bg-red-100 text-[#B42318] dark:bg-red-950/70 dark:text-red-300'
                                : 'bg-[var(--bg-sage)] text-[var(--brand-forest)]'
                            }`}
                          >
                            {EVENT_LABELS[ev.action] || ev.action}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">
                          {ev.resource_type} ({ev.resource_id?.slice(0, 8) || '—'})
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">
                          {ev.actor_id?.slice(0, 8) || 'system'}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">
                          {new Date(ev.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedAuditId(expanded ? null : ev.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-forest)] hover:underline"
                          >
                            {expanded ? <>Hide <ChevronUp className="h-3.5 w-3.5" /></> : <>Details <ChevronDown className="h-3.5 w-3.5" /></>}
                          </button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr key={`${ev.id}-det`} className="bg-[var(--bg-app)]">
                          <td colSpan={5} className="px-4 py-3 text-xs font-mono text-[var(--text-secondary)]">
                            event={ev.action} • outcome={ev.outcome} • resource_id={ev.resource_id || 'null'} • actor_id={ev.actor_id || 'null'} • metadata={JSON.stringify(ev.metadata)}
                          </td>
                        </tr>
                      )}
                    </>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Spacious Pending Submission Detail Drawer */}
      {selectedPending && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => { if (e.target === e.currentTarget) setSelectedPending(null) }}
        >
          <div className="glass-surface flex h-full w-full max-w-[740px] flex-col border-l border-[var(--border-color)]">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-color)] px-6 py-4">
              <div>
                <h3 className="text-xl font-bold text-[var(--text-primary)]">{selectedPending.title}</h3>
                <p className="text-xs font-medium text-[var(--accent-terracotta)]">
                  Local Names: {(selectedPending.local_names || []).join(', ') || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPending(null)}
                aria-label="Close submission drawer"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[var(--border-color)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 text-xs">
                <p><strong className="text-[var(--text-primary)]">Region:</strong> {selectedPending.region || '—'}</p>
                <p><strong className="text-[var(--text-primary)]">Language:</strong> {selectedPending.language || '—'}</p>
                <p><strong className="text-[var(--text-primary)]">Community:</strong> {selectedPending.community || '—'}</p>
                <p><strong className="text-[var(--text-primary)]">Attribution:</strong> {selectedPending.attribution_choice}</p>
              </div>

              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5 space-y-3 text-sm">
                <p><strong>Cultural Context &amp; Summary:</strong><br />{selectedPending.description}</p>
                <p><strong>Ingredients:</strong><br />{(selectedPending.ingredients || []).join(', ') || '—'}</p>
                <p><strong>Preparation Method:</strong><br />{selectedPending.method || '—'}</p>
              </div>

              {(selectedPending.media_object_key || selectedPending.voice_object_key) && (
                <div className="space-y-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">Attached Media</h4>
                  {selectedPending.media_object_key && (
                    imagePreviewUrl ? (
                      <img src={imagePreviewUrl} alt={selectedPending.title} className="max-h-72 rounded-xl border border-[var(--border-color)] object-contain" />
                    ) : (
                      <p className="text-xs text-[var(--text-secondary)]">Loading image...</p>
                    )
                  )}
                  {selectedPending.voice_object_key && (
                    <div className="space-y-1.5">
                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <Volume2 className="h-4 w-4 text-[var(--brand-forest)]" /> Contributor Voice Recording
                      </p>
                      {audioPreviewUrl ? (
                        <audio controls src={audioPreviewUrl} className="w-full" />
                      ) : (
                        <p className="text-xs text-[var(--text-secondary)]">Loading audio...</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border-color)] px-6 py-4 bg-[var(--bg-card)]">
              <button
                type="button"
                onClick={() => decideContrib(selectedPending.id, 'REJECTED')}
                className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-4 text-xs font-semibold hover:bg-[var(--bg-muted)]"
              >
                Reject
              </button>
              <button
                type="button"
                onClick={() => decideContrib(selectedPending.id, 'APPROVED')}
                className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-xs font-semibold text-white hover:bg-[var(--brand-forest-hover)]"
              >
                Approve &amp; Publish
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this recipe?"
        message={`"${deleteTarget?.title}" will be immediately removed from search and AI answers.`}
        confirmLabel="Yes, Delete Recipe"
        destructive={true}
        loading={deleting}
        onConfirm={confirmDeleteRecipe}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
