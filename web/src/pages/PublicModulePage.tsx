import { useEffect, useState } from 'react'
import { API_BASE, apiFetch } from '../lib/api'

interface RecipeCard {
  id: string
  title: string
  local_names: string[]
  region: string | null
  community?: string | null
  season?: string | null
  language: string
  kind: string
  summary: string
  ingredients: string[]
  method: string | null
  preparation_context?: string | null
  media_attachments?: { image?: string; audio?: string }
  attribution: string
  source_citation: string
  like_count?: number
}

interface MarkerRow {
  marker_name: string
  raw_value: string
  comparator: string
  numeric_value: number | null
  unit: string
}

export default function PublicModulePage({ token }: { token: string }) {
  const [tab, setTab] = useState<'discover' | 'report' | 'saved'>('discover')

  // Discovery / RAG state
  const [query, setQuery] = useState('')
  const [ragLoading, setRagLoading] = useState(false)
  const [ragAnswer, setRagAnswer] = useState<string | null>(null)
  const [ragRecipes, setRagRecipes] = useState<RecipeCard[]>([])
  const [allRecipes, setAllRecipes] = useState<RecipeCard[]>([])
  const [savedRecipes, setSavedRecipes] = useState<RecipeCard[]>([])
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>({})
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeCard | null>(null)

  // Report state
  const [consent, setConsent] = useState(false)
  const [saveHistory, setSaveHistory] = useState(false)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [markers, setMarkers] = useState<MarkerRow[]>([
    { marker_name: 'Hemoglobin', raw_value: '11.2', comparator: '=', numeric_value: 11.2, unit: 'g/dL' },
  ])
  const [reportId, setReportId] = useState<string | null>(null)
  const [revision, setRevision] = useState(1)
  const [reportStatus, setReportStatus] = useState<string | null>(null)
  const [escalationMsg, setEscalationMsg] = useState<string | null>(null)
  const [escalationLevel, setEscalationLevel] = useState<string>('NONE')
  const [aiExplanation, setAiExplanation] = useState<string | null>(null)
  const [detMarkers, setDetMarkers] = useState<Array<{ marker_name: string; raw_value: string; unit: string | null; classification: string }>>([])
  const [error, setError] = useState<string | null>(null)

  async function loadCatalogAndSaved() {
    try {
      const cat = await apiFetch<{ items: RecipeCard[] }>('/foods?limit=50')
      setAllRecipes(cat.items)
      const counts: Record<string, number> = {}
      cat.items.forEach((r) => { counts[r.id] = r.like_count ?? 0 })
      setLikeCounts(counts)
    } catch {
      // ignore
    }
    try {
      const sv = await apiFetch<{ items: RecipeCard[] }>('/saved-recipes', { token })
      setSavedRecipes(sv.items)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadCatalogAndSaved()
    const timer = setInterval(loadCatalogAndSaved, 10000)
    const onFocus = () => loadCatalogAndSaved()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [token])

  async function runDiscover(customFindings?: string) {
    setError(null)
    setRagLoading(true)
    try {
      const res = await apiFetch<{
        status: string
        answer: string
        recipes: RecipeCard[]
      }>('/rag/discover', {
        method: 'POST',
        token,
        body: JSON.stringify({
          query: query.trim(),
          report_findings: customFindings || undefined,
          language: 'en',
        }),
      })
      setRagAnswer(res.answer)
      setRagRecipes(res.recipes || [])
      setTab('discover')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery failed')
    } finally {
      setRagLoading(false)
    }
  }

  async function toggleLike(id: string) {
    const res = await apiFetch<{ like_count: number }>(`/foods/${id}/like`, { method: 'POST', token })
    setLikeCounts((prev) => ({ ...prev, [id]: res.like_count }))
  }

  async function toggleSave(id: string) {
    await apiFetch(`/foods/${id}/save`, { method: 'POST', token })
    loadCatalogAndSaved()
  }

  async function handleUploadReport() {
    if (!consent) {
      setError('Please check the "Consent (Required)" box first before uploading.')
      return
    }
    if (!uploadFile) {
      setError('Please click "Choose File" and select a JPG, PNG, or PDF report first.')
      return
    }
    setError(null)
    const fd = new FormData()
    fd.append('file', uploadFile)
    fd.append('processing_consent', 'true')
    fd.append('save_history_consent', String(saveHistory))
    try {
      const res = await apiFetch<{
        report_id: string
        status: string
        revision: number
        extracted_markers: MarkerRow[]
      }>('/report/extract', { method: 'POST', token, body: fd })
      setReportId(res.report_id)
      setRevision(res.revision || 1)
      setReportStatus(res.status)
      if (res.extracted_markers?.length > 0) {
        setMarkers(res.extracted_markers)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    }
  }

  async function handleManualSubmit() {
    if (!consent) {
      setError('Processing consent is required.')
      return
    }
    setError(null)
    try {
      const res = await apiFetch<{ report_id: string; status: string; revision: number }>('/report/manual', {
        method: 'POST',
        token,
        body: JSON.stringify({
          processing_consent: true,
          save_history_consent: saveHistory,
          markers,
        }),
      })
      setReportId(res.report_id)
      setRevision(res.revision)
      setReportStatus(res.status)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed')
    }
  }

  async function confirmAndInterpret() {
    if (!reportId) return
    setError(null)
    try {
      const v = await apiFetch<{ revision: number; verified_revision: number; status: string }>(
        `/report/${reportId}/verify`,
        {
          method: 'PUT',
          token,
          body: JSON.stringify({ expected_revision: revision, markers, confirm_verified: true }),
        },
      )
      setRevision(v.revision)
      const interp = await apiFetch<{
        status: string
        ai_explanation: string | null
        deterministic: {
          escalation_level: string
          escalation_message: string | null
          markers: Array<{ marker_name: string; raw_value: string; unit: string | null; classification: string }>
        }
      }>('/report/interpret', {
        method: 'POST',
        token,
        body: JSON.stringify({ report_id: reportId, verified_revision: v.verified_revision, include_ai_explanation: true }),
      })
      setReportStatus(interp.status)
      setEscalationLevel(interp.deterministic.escalation_level)
      setEscalationMsg(interp.deterministic.escalation_message)
      setDetMarkers(interp.deterministic.markers)
      setAiExplanation(interp.ai_explanation)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Interpretation failed')
    }
  }

  async function deleteMyReport() {
    if (!reportId) return
    await apiFetch('/report/delete', { method: 'POST', token, body: JSON.stringify({ report_id: reportId }) })
    setReportId(null)
    setReportStatus('DELETED')
    setDetMarkers([])
    setAiExplanation(null)
    setEscalationMsg(null)
  }

  const displayedRecipes = ragRecipes.length > 0 ? ragRecipes : allRecipes

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setTab('discover')} className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === 'discover' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          Tribal Remedy Discovery (RAG)
        </button>
        <button onClick={() => setTab('report')} className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === 'report' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          Health Report Interpreter
        </button>
        <button onClick={() => setTab('saved')} className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === 'saved' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          Saved Recipes ({savedRecipes.length})
        </button>
      </div>

      {error && <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</div>}

      {tab === 'discover' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask about traditional foods, regional recipes, or ingredients (e.g. Jharkhand mahua, Assam khar, Ragi)..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
              <button
                onClick={() => runDiscover()}
                disabled={ragLoading}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              >
                {ragLoading ? 'Searching...' : 'Ask RAG'}
              </button>
            </div>
            {ragAnswer && (
              <div className="rounded-lg border border-emerald-500/30 bg-slate-950 p-4 text-sm text-slate-100 whitespace-pre-line">
                {ragAnswer}
              </div>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {displayedRecipes.map((r) => (
              <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white">{r.title}</h3>
                    <p className="text-xs text-emerald-400">
                      {(r.local_names || []).join(', ')} • {r.region || 'India'} ({r.language})
                    </p>
                  </div>
                  <div className="flex gap-1.5 text-xs">
                    <button onClick={() => toggleLike(r.id)} className="rounded border border-slate-700 px-2 py-1 text-rose-300 hover:bg-slate-800">
                      ♥ {likeCounts[r.id] ?? r.like_count ?? 0}
                    </button>
                    <button onClick={() => toggleSave(r.id)} className="rounded border border-slate-700 px-2 py-1 text-sky-300 hover:bg-slate-800">
                      Save
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-300">{r.summary}</p>
                {r.ingredients && r.ingredients.length > 0 && (
                  <p className="text-xs text-slate-400"><strong>Ingredients:</strong> {r.ingredients.join(', ')}</p>
                )}
                <div className="flex items-center justify-between pt-1">
                  <p className="text-[11px] text-slate-500">Source: {r.source_citation || r.attribution}</p>
                  <button
                    type="button"
                    onClick={() => setSelectedRecipe(r)}
                    className="rounded border border-emerald-700/50 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-900/50"
                  >
                    View Full Recipe →
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'report' && (
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 space-y-2 text-xs text-slate-200">
            <p className="font-semibold text-amber-300">Step 1: Accept Consent</p>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span><strong>Consent (Required):</strong> Allow AAhar to read and explain these lab values.</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-slate-300">
              <input type="checkbox" checked={saveHistory} onChange={(e) => setSaveHistory(e.target.checked)} />
              <span><strong>Save History (Optional):</strong> Keep this report saved (otherwise deleted after 24 hours).</span>
            </label>
          </div>

          <div className="space-y-2 border-t border-slate-800 pt-3">
            <p className="text-xs font-semibold text-white">Step 2A: Upload a Report Image or PDF (Optional)</p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null
                  setUploadFile(f)
                  if (f) setError(null)
                }}
                className="text-xs text-slate-300"
              />
              <button
                type="button"
                onClick={handleUploadReport}
                disabled={!uploadFile}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Upload &amp; Extract
              </button>
              <span className="text-[11px] text-slate-400">
                {uploadFile ? `Selected: ${uploadFile.name}` : 'No file selected (use Step 2B below for manual entry)'}
              </span>
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-800 pt-3">
            <p className="text-xs font-semibold text-white">Step 2B: Or Enter / Edit Lab Values Manually</p>
            <div className="hidden sm:grid sm:grid-cols-4 gap-2 text-[11px] text-slate-400 px-1">
              <span>Test Name (e.g. Hemoglobin)</span>
              <span>Result Value (e.g. 11.2)</span>
              <span>Unit (e.g. g/dL, mg/dL)</span>
              <span>Action</span>
            </div>
            {markers.map((m, idx) => (
              <div key={idx} className="grid gap-2 sm:grid-cols-4">
                <input value={m.marker_name} onChange={(e) => { const next = [...markers]; next[idx].marker_name = e.target.value; setMarkers(next) }} placeholder="Test Name (e.g. Hemoglobin)" className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white" />
                <input value={m.raw_value} onChange={(e) => { const next = [...markers]; next[idx].raw_value = e.target.value; next[idx].numeric_value = Number(e.target.value) || null; setMarkers(next) }} placeholder="Value (e.g. 11.2)" className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white" />
                <input value={m.unit || ''} onChange={(e) => { const next = [...markers]; next[idx].unit = e.target.value; setMarkers(next) }} placeholder="Unit (e.g. g/dL)" className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white" />
                <button type="button" onClick={() => setMarkers([...markers, { marker_name: '', raw_value: '', comparator: '=', numeric_value: null, unit: '' }])} className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800">
                  + Add Row
                </button>
              </div>
            ))}
            <button onClick={handleManualSubmit} className="mt-2 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500">
              Submit Manual Values
            </button>
          </div>

          {reportId && (
            <div className="flex flex-wrap gap-2">
              <button onClick={confirmAndInterpret} className="rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500">
                Confirm Values &amp; Explain
              </button>
              <button onClick={deleteMyReport} className="rounded-lg border border-rose-700 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-950">
                Delete Report
              </button>
            </div>
          )}

          {reportStatus && <p className="text-xs text-slate-400">Status: {reportStatus}</p>}
          {escalationMsg && (
            <div className={`rounded-lg border p-3 text-xs font-medium ${escalationLevel === 'CRITICAL_FIXED' ? 'border-rose-500 bg-rose-950/70 text-rose-100' : 'border-amber-500 bg-amber-950/60 text-amber-100'}`}>
              {escalationMsg}
            </div>
          )}
          {detMarkers.length > 0 && (
            <div className="space-y-1.5">
              {detMarkers.map((dm, i) => (
                <div key={i} className="flex justify-between rounded bg-slate-950 px-3 py-1.5 text-xs">
                  <span>{dm.marker_name}: {dm.raw_value} {dm.unit}</span>
                  <span className="font-semibold text-emerald-300">{dm.classification}</span>
                </div>
              ))}
              {aiExplanation && (
                <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-200 whitespace-pre-line">
                  <strong className="text-emerald-400 block mb-1">Plain-Language Explanation (Educational):</strong>
                  {aiExplanation}
                </div>
              )}
              <button
                onClick={() => runDiscover(detMarkers.map((d) => `${d.marker_name} ${d.classification}`).join(' '))}
                className="mt-2 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
              >
                Discover Traditional Cultural Foods (RAG)
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'saved' && (
        <div className="grid gap-4 md:grid-cols-2">
          {savedRecipes.length === 0 ? (
            <p className="text-sm text-slate-400">No saved recipes yet. Click Save on any recipe to add it here.</p>
          ) : (
            savedRecipes.map((r) => (
              <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
                <div className="flex justify-between">
                  <h3 className="font-semibold text-white">{r.title}</h3>
                  <button onClick={() => toggleSave(r.id)} className="text-xs text-rose-300 hover:underline">Remove</button>
                </div>
                <p className="text-xs text-slate-300">{r.summary}</p>
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-slate-500">{r.source_citation}</p>
                  <button
                    type="button"
                    onClick={() => setSelectedRecipe(r)}
                    className="rounded border border-emerald-700/50 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-900/50"
                  >
                    View Full Recipe →
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {selectedRecipe && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-xl font-bold text-white">{selectedRecipe.title}</h2>
                <p className="text-xs text-emerald-400">
                  Local Names: {(selectedRecipe.local_names || []).join(', ') || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecipe(null)}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                Close
              </button>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 text-xs text-slate-300">
              <p><strong className="text-white">Region:</strong> {selectedRecipe.region || 'India'}</p>
              <p><strong className="text-white">Language:</strong> {selectedRecipe.language || '—'}</p>
              <p><strong className="text-white">Type:</strong> {selectedRecipe.kind}</p>
              <p><strong className="text-white">Attribution:</strong> {selectedRecipe.attribution}</p>
            </div>

            <div className="space-y-3 text-xs text-slate-200">
              <p><strong className="text-white">Summary &amp; Cultural Context:</strong><br />{selectedRecipe.summary}</p>
              {selectedRecipe.ingredients && selectedRecipe.ingredients.length > 0 && (
                <div>
                  <strong className="text-white">Ingredients:</strong>
                  <ul className="mt-1 list-disc list-inside space-y-0.5 text-slate-300">
                    {selectedRecipe.ingredients.map((ing, i) => <li key={i}>{ing}</li>)}
                  </ul>
                </div>
              )}
              {(selectedRecipe.method || selectedRecipe.preparation_context) && (
                <p>
                  <strong className="text-white">Preparation Method:</strong><br />
                  {selectedRecipe.method || selectedRecipe.preparation_context}
                </p>
              )}
            </div>

            {selectedRecipe.media_attachments && (selectedRecipe.media_attachments.image || selectedRecipe.media_attachments.audio) && (
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-4">
                <h4 className="text-xs font-semibold text-white">Recipe Media</h4>
                {selectedRecipe.media_attachments.image && (
                  <img
                    src={`${API_BASE}/foods/${selectedRecipe.id}/media/image`}
                    alt={selectedRecipe.title}
                    className="max-h-64 rounded-lg border border-slate-800 object-contain"
                  />
                )}
                {selectedRecipe.media_attachments.audio && (
                  <audio controls src={`${API_BASE}/foods/${selectedRecipe.id}/media/audio`} className="w-full" />
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
              <span className="text-slate-400">Source: {selectedRecipe.source_citation || selectedRecipe.attribution}</span>
              <div className="flex gap-2">
                <button onClick={() => toggleLike(selectedRecipe.id)} className="rounded border border-slate-700 px-3 py-1.5 text-rose-300 hover:bg-slate-800">
                  ♥ {likeCounts[selectedRecipe.id] ?? selectedRecipe.like_count ?? 0}
                </button>
                <button onClick={() => toggleSave(selectedRecipe.id)} className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500">
                  Save Recipe
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
