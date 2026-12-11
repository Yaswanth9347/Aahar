import Fuse from 'fuse.js'
import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../lib/api'
import { applySnapshotAndInvalidate, offlineDb, type CachedFoodEntry } from '../lib/db'
import { STRINGS, type Lang } from '../lib/i18n'

interface FoodDetail extends CachedFoodEntry {
  source_name?: string
  source_citation?: string
  source_license?: string
  nutrients?: Array<{
    nutrient_name: string
    amount: number | null
    unit: string
    measurement_basis: string
    source_citation: string
  }>
}

export default function FoodsPage({
  mode,
  lang,
}: {
  mode: 'foods' | 'library'
  lang: Lang
}) {
  const [entries, setEntries] = useState<CachedFoodEntry[]>([])
  const [query, setQuery] = useState('')
  const [regionFilter, setRegionFilter] = useState('')
  const [seasonFilter, setSeasonFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastSynced, setLastSynced] = useState<string | null>(null)
  const [counts, setCounts] = useState<{ real_sourced: number; synthetic_demo: number } | null>(null)
  const [selected, setSelected] = useState<FoodDetail | null>(null)
  const [corrField, setCorrField] = useState('summary')
  const [corrValue, setCorrValue] = useState('')
  const [corrRationale, setCorrRationale] = useState('')
  const [corrStatus, setCorrStatus] = useState<string | null>(null)

  async function syncCatalog() {
    setLoading(true)
    setError(null)
    try {
      const meta = await offlineDb.syncMeta.get('catalog')
      const since = meta?.snapshot_version ?? 0
      const snap = await apiFetch<{
        snapshot_version: number
        full_refresh_required: boolean
        entries: CachedFoodEntry[]
        tombstones: Array<{ entry_id: string; version: number; reason: string }>
        counts: { real_sourced: number; synthetic_demo: number }
      }>(`/catalog/snapshot?since_version=${since}`)
      await applySnapshotAndInvalidate(snap)
      setCounts(snap.counts)
      setLastSynced(new Date().toISOString())
    } catch (e) {
      if (navigator.onLine) {
        setError(e instanceof Error ? e.message : 'Failed to sync catalog')
      }
    } finally {
      const cached = await offlineDb.foods.toArray()
      const meta = await offlineDb.syncMeta.get('catalog')
      if (meta) {
        setLastSynced(meta.last_synced_at)
        setCounts({ real_sourced: meta.real_count, synthetic_demo: meta.demo_count })
      }
      setEntries(cached)
      setLoading(false)
    }
  }

  useEffect(() => {
    syncCatalog()
  }, [])

  const kindFiltered = useMemo(() => {
    return entries.filter((e) => {
      if (mode === 'foods') return e.kind === 'food_composition'
      return e.kind === 'cultural_practice' || e.kind === 'recipe'
    })
  }, [entries, mode])

  const filtered = useMemo(() => {
    let list = kindFiltered
    if (regionFilter) {
      list = list.filter((e) => (e.region || '').toLowerCase().includes(regionFilter.toLowerCase()))
    }
    if (seasonFilter) {
      list = list.filter((e) => (e.season || '').toLowerCase().includes(seasonFilter.toLowerCase()))
    }
    if (!query.trim()) return list
    const fuse = new Fuse(list, {
      keys: ['title', 'local_names', 'summary', 'food_group', 'region'],
      threshold: 0.35,
    })
    return fuse.search(query).map((r) => r.item)
  }, [kindFiltered, query, regionFilter, seasonFilter])

  async function openDetail(entry: CachedFoodEntry) {
    setCorrStatus(null)
    if (!navigator.onLine) {
      setSelected(entry)
      return
    }
    try {
      const detail = await apiFetch<FoodDetail>(`/foods/${entry.id}`)
      setSelected(detail)
    } catch {
      setSelected(entry)
    }
  }

  async function toggleSaveOffline(entry: CachedFoodEntry) {
    await offlineDb.foods.put({ ...entry, saved_offline: !entry.saved_offline })
    setEntries(await offlineDb.foods.toArray())
  }

  async function submitCorrection(e: React.FormEvent) {
    e.preventDefault()
    if (!selected) return
    try {
      await apiFetch(`/foods/${selected.id}/corrections`, {
        method: 'POST',
        body: JSON.stringify({
          suggested_field: corrField,
          suggested_value: corrValue,
          rationale: corrRationale,
        }),
      })
      setCorrStatus('Correction submitted to review queue.')
      setCorrValue('')
      setCorrRationale('')
    } catch (err) {
      setCorrStatus(err instanceof Error ? err.message : 'Failed to submit correction')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {mode === 'foods' ? STRINGS[lang].navFoods : STRINGS[lang].navLibrary}
          </h1>
          <p className="text-xs text-slate-400">
            {mode === 'foods'
              ? 'Approved food composition records with stated measurement basis.'
              : 'Documented cultural practices & recipes (educational heritage, never medical treatment).'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {counts && (
            <span className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-300">
              Real: {counts.real_sourced} | Demo Fixtures: {counts.synthetic_demo}
            </span>
          )}
          <button
            onClick={syncCatalog}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500"
          >
            {STRINGS[lang].syncOffline}
          </button>
        </div>
      </div>

      {lastSynced && (
        <p className="text-xs text-slate-400">
          Last synced: {new Date(lastSynced).toLocaleString()}
        </p>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={STRINGS[lang].searchPlaceholder}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
        />
        <input
          type="text"
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value)}
          placeholder="Filter by region..."
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
        />
        <input
          type="text"
          value={seasonFilter}
          onChange={(e) => setSeasonFilter(e.target.value)}
          placeholder="Filter by season..."
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
        />
      </div>

      {loading ? (
        <p className="text-sm text-slate-400">Loading catalog...</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-slate-400">No matching approved entries found.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-lg font-semibold text-white">{item.title}</h2>
                  {item.is_synthetic_demo && (
                    <span className="rounded bg-amber-950 px-2 py-0.5 text-[10px] font-medium text-amber-300 border border-amber-700/40">
                      DEMO FIXTURE
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-emerald-400">
                  Local names: {item.local_names.join(', ') || '—'}
                </p>
                <p className="mt-2 text-sm text-slate-300">{item.summary}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
                  {item.region && <span>Region: {item.region}</span>}
                  {item.season && <span>• Season: {item.season}</span>}
                  <span>• Attribution: {item.attribution}</span>
                </div>
              </div>
              <div className="mt-4 flex items-center gap-2">
                <button
                  onClick={() => openDetail(item)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                >
                  View Details
                </button>
                <button
                  onClick={() => toggleSaveOffline(item)}
                  className="rounded-lg border border-emerald-700/50 bg-emerald-950/50 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-900/50"
                >
                  {item.saved_offline ? 'Saved Offline' : 'Save Offline'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="rounded-xl border border-emerald-500/40 bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-xl font-bold text-white">{selected.title}</h2>
              <p className="text-xs text-slate-400">
                Status: {selected.review_status} • Version {selected.version} • Source: {selected.source_citation || selected.attribution}
              </p>
            </div>
            <button
              onClick={() => setSelected(null)}
              className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              Close
            </button>
          </div>
          {selected.preparation_context && (
            <p className="text-sm text-slate-300">
              <strong className="text-white">Preparation context:</strong> {selected.preparation_context}
            </p>
          )}
          {selected.nutrients && selected.nutrients.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">Nutrients</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-1.5 pr-4">Nutrient</th>
                      <th className="py-1.5 pr-4">Amount</th>
                      <th className="py-1.5 pr-4">Basis</th>
                      <th className="py-1.5">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.nutrients.map((n, i) => (
                      <tr key={i} className="border-b border-slate-800/60">
                        <td className="py-1.5 pr-4 font-medium text-white">{n.nutrient_name}</td>
                        <td className="py-1.5 pr-4">{n.amount !== null ? `${n.amount} ${n.unit}` : 'Missing'}</td>
                        <td className="py-1.5 pr-4">{n.measurement_basis}</td>
                        <td className="py-1.5">{n.source_citation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <form onSubmit={submitCorrection} className="border-t border-slate-800 pt-4 space-y-2">
            <h3 className="text-sm font-semibold text-white">Suggest a Correction</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={corrField}
                onChange={(e) => setCorrField(e.target.value)}
                placeholder="Field (e.g. summary)"
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                value={corrValue}
                onChange={(e) => setCorrValue(e.target.value)}
                placeholder="Suggested value"
                required
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                value={corrRationale}
                onChange={(e) => setCorrRationale(e.target.value)}
                placeholder="Source / rationale"
                required
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
            >
              Submit Correction
            </button>
            {corrStatus && <p className="text-xs text-emerald-300">{corrStatus}</p>}
          </form>
        </div>
      )}
    </div>
  )
}
