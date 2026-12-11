import { useEffect, useState } from 'react'
import { apiFetch } from '../lib/api'

interface ContributionItem {
  id: string
  title: string
  kind: string
  status: string
  reviewer_notes: string | null
}

interface LedgerItem {
  id: string
  contribution_id: string
  credit_amount: number
  is_simulated: boolean
  note: string
}

export default function ContributePage({ token }: { token: string | null }) {
  const [title, setTitle] = useState('')
  const [localNames, setLocalNames] = useState('')
  const [region, setRegion] = useState('')
  const [community, setCommunity] = useState('')
  const [kind, setKind] = useState<'food_composition' | 'recipe' | 'cultural_practice'>('cultural_practice')
  const [description, setDescription] = useState('')
  const [attribution, setAttribution] = useState<'individual' | 'community' | 'anonymous'>('community')
  const [consent, setConsent] = useState(false)
  const [items, setItems] = useState<ContributionItem[]>([])
  const [ledger, setLedger] = useState<LedgerItem[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function loadMine() {
    if (!token) return
    try {
      const res = await apiFetch<{ contributions: ContributionItem[]; benefit_ledger: LedgerItem[] }>('/contribute', { token })
      setItems(res.contributions)
      setLedger(res.benefit_ledger)
    } catch {
      // ignore if unauthenticated
    }
  }

  useEffect(() => {
    loadMine()
  }, [token])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setMsg(null)
    if (!token) {
      setError('Select a Demo User in the header to submit a contribution.')
      return
    }
    try {
      const res = await apiFetch<{ id: string; status: string }>('/contribute', {
        method: 'POST',
        token,
        body: JSON.stringify({
          title,
          local_names: localNames.split(',').map((s) => s.trim()).filter(Boolean),
          region,
          community,
          kind,
          description,
          attribution_choice: attribution,
          informed_consent: consent,
        }),
      })
      setMsg(`Submitted (${res.status}). Kept private until reviewer approval.`)
      setTitle('')
      setDescription('')
      loadMine()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed')
    }
  }

  async function withdraw(id: string) {
    if (!token) return
    await apiFetch(`/contribute/${id}/withdraw`, { method: 'POST', token })
    loadMine()
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Community Contributor</h1>
        <p className="text-xs text-slate-400">
          New submissions stay PENDING and private until reviewed. Benefit credits are simulated only.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Food / Practice Name" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
          <input value={localNames} onChange={(e) => setLocalNames(e.target.value)} placeholder="Local names (comma-separated)" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
          <input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="Region" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
          <input value={community} onChange={(e) => setCommunity(e.target.value)} placeholder="Community" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
            <option value="cultural_practice">Cultural Practice</option>
            <option value="recipe">Recipe</option>
            <option value="food_composition">Food Composition</option>
          </select>
          <select value={attribution} onChange={(e) => setAttribution(e.target.value as typeof attribution)} className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
            <option value="community">Attribute to Community</option>
            <option value="individual">Attribute to Individual</option>
            <option value="anonymous">Anonymous Attribution</option>
          </select>
        </div>
        <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} required placeholder="Describe preparation and cultural context..." className="w-full rounded border border-slate-700 bg-slate-950 p-3 text-sm text-white" />
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          I give informed consent to share this educational cultural knowledge.
        </label>
        <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500">
          Submit Contribution
        </button>
        {msg && <p className="text-xs text-emerald-300">{msg}</p>}
        {error && <p className="text-xs text-rose-300">{error}</p>}
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-white">My Submissions ({items.length})</h2>
          <div className="mt-2 space-y-2">
            {items.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded border border-slate-800 bg-slate-950 p-2.5 text-xs">
                <div>
                  <p className="font-medium text-white">{c.title}</p>
                  <p className="text-slate-400">Status: {c.status}</p>
                </div>
                {c.status !== 'WITHDRAWN' && (
                  <button onClick={() => withdraw(c.id)} className="rounded border border-rose-700 px-2 py-1 text-rose-300 hover:bg-rose-950">
                    Withdraw
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-white">Simulated Benefit Ledger</h2>
          <p className="text-[11px] text-amber-300">SIMULATED ONLY — No monetary payouts.</p>
          <div className="mt-2 space-y-2">
            {ledger.map((l) => (
              <div key={l.id} className="rounded border border-slate-800 bg-slate-950 p-2.5 text-xs">
                <p className="font-medium text-emerald-300">+{l.credit_amount} Simulated Credits</p>
                <p className="text-slate-400">{l.note}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
