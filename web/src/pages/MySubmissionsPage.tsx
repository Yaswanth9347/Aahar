import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Clock, PlusCircle, Sprout, XCircle, Ban } from 'lucide-react'
import { apiFetch } from '../lib/api'
import ConfirmDialog from '../components/ConfirmDialog'
import type { MyContribution } from '../types'

export default function MySubmissionsPage({ token }: { token: string }) {
  const [items, setItems] = useState<MyContribution[]>([])
  const [loading, setLoading] = useState(true)
  const [withdrawTarget, setWithdrawTarget] = useState<MyContribution | null>(null)
  const [withdrawing, setWithdrawing] = useState(false)

  async function loadMine() {
    try {
      const res = await apiFetch<{ contributions: MyContribution[] }>('/contribute', { token })
      setItems(res.contributions || [])
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadMine()
    const timer = setInterval(loadMine, 10000)
    return () => clearInterval(timer)
  }, [token])

  async function confirmWithdraw() {
    if (!withdrawTarget) return
    setWithdrawing(true)
    try {
      await apiFetch(`/contribute/${withdrawTarget.id}/withdraw`, { method: 'POST', token })
      setWithdrawTarget(null)
      loadMine()
    } finally {
      setWithdrawing(false)
    }
  }

  function statusBadge(status: MyContribution['status']) {
    if (status === 'APPROVED') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-[#2E7D52] dark:bg-emerald-950/70 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" /> Approved
        </span>
      )
    }
    if (status === 'REJECTED') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-[#B42318] dark:bg-red-950/70 dark:text-red-300">
          <XCircle className="h-3.5 w-3.5" /> Rejected
        </span>
      )
    }
    if (status === 'WITHDRAWN') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-muted)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">
          <Ban className="h-3.5 w-3.5" /> Withdrawn
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-[#B7791F] dark:bg-amber-950/70 dark:text-amber-300">
        <Clock className="h-3.5 w-3.5" /> Pending Review
      </span>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
            My Submissions
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Track moderation status or withdraw any recipe you have contributed.
          </p>
        </div>
        <Link
          to="/contribute"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[var(--brand-forest-btn)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)]"
        >
          <PlusCircle className="h-4 w-4" />
          Contribute Recipe
        </Link>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-10 text-center space-y-3">
          <Sprout className="mx-auto h-9 w-9 text-[var(--brand-forest)]" />
          <p className="text-base font-semibold text-[var(--text-primary)]">You have not submitted any recipes yet.</p>
          <Link
            to="/contribute"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white"
          >
            Share Your First Recipe
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-base font-bold text-[var(--text-primary)]">{item.title}</h3>
                  {statusBadge(item.status)}
                </div>
                {item.created_at && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Submitted on {new Date(item.created_at).toLocaleDateString()}
                  </p>
                )}
                {item.status === 'REJECTED' && item.reviewer_notes && (
                  <p className="mt-1 text-xs text-[#B42318] dark:text-red-300">
                    Reviewer feedback: {item.reviewer_notes}
                  </p>
                )}
              </div>

              {item.status !== 'WITHDRAWN' && (
                <button
                  type="button"
                  onClick={() => setWithdrawTarget(item)}
                  className="min-h-[44px] rounded-[10px] border border-red-300 px-4 text-xs font-semibold text-[#B42318] hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40"
                >
                  Withdraw
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(withdrawTarget)}
        title="Withdraw this submission?"
        message={`Withdrawing "${withdrawTarget?.title}" will remove it from public search and future recommendations.`}
        confirmLabel="Yes, Withdraw"
        destructive={true}
        loading={withdrawing}
        onConfirm={confirmWithdraw}
        onCancel={() => setWithdrawTarget(null)}
      />
    </div>
  )
}
