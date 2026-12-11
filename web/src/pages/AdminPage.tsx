import { useEffect, useState } from 'react'
import { apiFetch } from '../lib/api'

interface PendingContrib {
  id: string
  title: string
  kind: string
  region: string | null
  status: string
}

export default function AdminPage({ token }: { token: string | null }) {
  const [queue, setQueue] = useState<PendingContrib[]>([])
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  async function loadQueue() {
    if (!token) return
    setError(null)
    try {
      const res = await apiFetch<{ contributions: PendingContrib[] }>('/admin/review', { token })
      setQueue(res.contributions)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin/Reviewer role required')
    }
  }

  useEffect(() => {
    loadQueue()
  }, [token])

  async function decide(id: string, decision: 'APPROVED' | 'REJECTED' | 'RESTRICTED') {
    if (!token) return
    setMsg(null)
    setError(null)
    try {
      await apiFetch('/admin/review', {
        method: 'POST',
        token,
        body: JSON.stringify({ contribution_id: id, decision, notes: `Decision: ${decision}` }),
      })
      setMsg(`Contribution ${decision}.`)
      loadQueue()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Admin &amp; Expert Review</h1>
        <p className="text-xs text-slate-400">
          Server-enforced reviewer/admin controls. Self-approval is blocked.
        </p>
      </div>

      {error && <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</div>}
      {msg && <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 p-3 text-sm text-emerald-200">{msg}</div>}

      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="text-sm font-semibold text-white mb-3">Pending Contributions ({queue.length})</h2>
        {queue.length === 0 ? (
          <p className="text-xs text-slate-400">No pending contributions.</p>
        ) : (
          <div className="space-y-2">
            {queue.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950 p-3 text-xs">
                <div>
                  <p className="font-medium text-white">{c.title}</p>
                  <p className="text-slate-400">{c.kind} • {c.region || 'Unspecified region'}</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => decide(c.id, 'APPROVED')} className="rounded bg-emerald-600 px-2.5 py-1 text-white hover:bg-emerald-500">
                    Approve
                  </button>
                  <button onClick={() => decide(c.id, 'REJECTED')} className="rounded bg-slate-700 px-2.5 py-1 text-white hover:bg-slate-600">
                    Reject
                  </button>
                  <button onClick={() => decide(c.id, 'RESTRICTED')} className="rounded bg-rose-700 px-2.5 py-1 text-white hover:bg-rose-600">
                    Mark Restricted
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
