import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  HelpCircle,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import ConfirmDialog from '../components/ConfirmDialog'
import MarkdownView from '../components/MarkdownView'
import RecipeCard from '../components/RecipeCard'
import RecipeDetailDrawer from '../components/RecipeDetailDrawer'
import type { MarkerRow, RecipeItem } from '../types'

interface EvaluatedMarker {
  marker_name: string
  raw_value: string
  numeric_value?: number
  unit: string | null
  classification: 'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL' | 'UNCLASSIFIED'
  ref_low?: number
  ref_high?: number
  reason?: string
}

export default function HealthReportsPage({ token }: { token: string }) {
  const navigate = useNavigate()
  const [stage, setStage] = useState<1 | 2 | 3 | 4>(1)

  // Stage 1: Consents (optional saveHistory NEVER preselected)
  const [consent, setConsent] = useState(false)
  const [saveHistory, setSaveHistory] = useState(false)

  // Stage 2: Add Report
  const [entryMode, setEntryMode] = useState<'upload' | 'manual'>('upload')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  // Stage 3: Verify Lab Values
  const [reportId, setReportId] = useState<string | null>(null)
  const [revision, setRevision] = useState(1)
  const [markers, setMarkers] = useState<MarkerRow[]>([
    { marker_name: 'Hemoglobin', raw_value: '', comparator: '=', numeric_value: null, unit: 'g/dL', is_extracted: false },
  ])
  const [interpreting, setInterpreting] = useState(false)

  // Stage 4: Insights Dashboard
  const [escalationLevel, setEscalationLevel] = useState<'NONE' | 'ABNORMAL_REFERRAL' | 'CRITICAL_FIXED'>('NONE')
  const [escalationMsg, setEscalationMsg] = useState<string | null>(null)
  const [detMarkers, setDetMarkers] = useState<EvaluatedMarker[]>([])
  const [aiExplanation, setAiExplanation] = useState<string | null>(null)
  const [disclaimer, setDisclaimer] = useState<string>('')
  const [showAllMarkers, setShowAllMarkers] = useState(false)
  const [ragLoading, setRagLoading] = useState(false)
  const [ragSummary, setRagSummary] = useState<string | null>(null)
  const [ragRecipes, setRagRecipes] = useState<RecipeItem[]>([])
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeItem | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleUploadReport() {
    if (!consent || !uploadFile) return
    setError(null)
    setUploading(true)
    const fd = new FormData()
    fd.append('file', uploadFile)
    fd.append('processing_consent', 'true')
    fd.append('save_history_consent', String(saveHistory))
    try {
      const res = await apiFetch<{
        report_id: string
        revision: number
        extracted_markers: MarkerRow[]
      }>('/report/extract', { method: 'POST', token, body: fd })
      setReportId(res.report_id)
      setRevision(res.revision || 1)
      if (res.extracted_markers && res.extracted_markers.length > 0) {
        setMarkers(res.extracted_markers.map((m) => ({ ...m, is_extracted: true })))
      } else {
        setMarkers([{ marker_name: '', raw_value: '', comparator: '=', numeric_value: null, unit: '', is_extracted: false }])
      }
      setStage(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to extract values from this file. Please try manual entry.')
    } finally {
      setUploading(false)
    }
  }

  async function handleManualProceed() {
    if (!consent) return
    const validRows = markers.filter((m) => m.marker_name.trim() && m.raw_value.trim())
    if (validRows.length === 0) {
      setError('Please enter at least one test name and value.')
      return
    }
    setError(null)
    setUploading(true)
    try {
      const res = await apiFetch<{ report_id: string; revision: number }>('/report/manual', {
        method: 'POST',
        token,
        body: JSON.stringify({
          processing_consent: true,
          save_history_consent: saveHistory,
          markers: validRows.map((m) => ({
            marker_name: m.marker_name.trim(),
            raw_value: m.raw_value.trim(),
            comparator: m.comparator || '=',
            numeric_value:
              (m.comparator || '=') === '=' && m.raw_value.trim() !== '' && !Number.isNaN(Number(m.raw_value))
                ? Number(m.raw_value)
                : null,
            unit: m.unit || null,
          })),
        }),
      })
      setReportId(res.report_id)
      setRevision(res.revision)
      setStage(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save manual values.')
    } finally {
      setUploading(false)
    }
  }

  async function handleConfirmAndExplain() {
    if (!reportId) return
    const cleanMarkers = markers
      .filter((m) => m.marker_name.trim() && m.raw_value.trim())
      .map((m) => ({
        marker_name: m.marker_name.trim(),
        raw_value: m.raw_value.trim(),
        comparator: m.comparator || '=',
        numeric_value:
          (m.comparator || '=') === '=' && m.raw_value.trim() !== '' && !Number.isNaN(Number(m.raw_value))
            ? Number(m.raw_value)
            : null,
        unit: m.unit || null,
      }))
    if (cleanMarkers.length === 0) {
      setError('Please keep at least one valid test value before continuing.')
      return
    }
    setError(null)
    setInterpreting(true)
    try {
      const v = await apiFetch<{ revision: number; verified_revision: number }>(`/report/${reportId}/verify`, {
        method: 'PUT',
        token,
        body: JSON.stringify({
          expected_revision: revision,
          markers: cleanMarkers,
          confirm_verified: true,
        }),
      })
      setRevision(v.revision)

      const interp = await apiFetch<{
        ai_explanation: string | null
        deterministic: {
          disclaimer: string
          escalation_level: 'NONE' | 'ABNORMAL_REFERRAL' | 'CRITICAL_FIXED'
          escalation_message: string | null
          markers: EvaluatedMarker[]
        }
      }>('/report/interpret', {
        method: 'POST',
        token,
        body: JSON.stringify({
          report_id: reportId,
          verified_revision: v.verified_revision,
          include_ai_explanation: true,
        }),
      })
      setDisclaimer(interp.deterministic.disclaimer)
      setEscalationLevel(interp.deterministic.escalation_level)
      setEscalationMsg(interp.deterministic.escalation_message)
      setDetMarkers(interp.deterministic.markers)
      setAiExplanation(interp.ai_explanation)
      setShowAllMarkers(false)
      setStage(4)

      // Automatically fetch RAG cultural recipe suggestions based on outside-range findings
      const abnormal = interp.deterministic.markers.filter((m) =>
        ['LOW', 'HIGH', 'CRITICAL'].includes(m.classification),
      )
      const findingsQuery = (abnormal.length > 0 ? abnormal : interp.deterministic.markers.slice(0, 3))
        .map((m) => `${m.marker_name} ${m.classification}`)
        .join(' ')
      setRagLoading(true)
      apiFetch<{ status: string; answer: string; recipes: RecipeItem[] }>('/rag/discover', {
        method: 'POST',
        token,
        body: JSON.stringify({ query: '', report_findings: findingsQuery, language: 'en' }),
      })
        .then((rag) => {
          if (rag.status === 'answered') {
            setRagSummary(rag.answer)
            setRagRecipes(rag.recipes || [])
          }
        })
        .catch(() => {
          setRagSummary(null)
          setRagRecipes([])
        })
        .finally(() => setRagLoading(false))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not interpret the report. Please try again.')
    } finally {
      setInterpreting(false)
    }
  }

  async function handleDeleteReport() {
    if (!reportId) return
    setDeleting(true)
    try {
      await apiFetch('/report/delete', {
        method: 'POST',
        token,
        body: JSON.stringify({ report_id: reportId }),
      })
      setConfirmDeleteOpen(false)
      setReportId(null)
      setDetMarkers([])
      setAiExplanation(null)
      setEscalationMsg(null)
      setStage(1)
      setConsent(false)
      setSaveHistory(false)
      setUploadFile(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete report.')
    } finally {
      setDeleting(false)
    }
  }

  const reviewedCount = detMarkers.length
  const normalCount = detMarkers.filter((m) => m.classification === 'NORMAL').length
  const outsideCount = detMarkers.filter((m) => ['LOW', 'HIGH', 'CRITICAL'].includes(m.classification)).length
  const unclassifiedCount = detMarkers.filter((m) => m.classification === 'UNCLASSIFIED').length

  const stages = [
    { num: 1, label: 'Privacy & Consent' },
    { num: 2, label: 'Add Report' },
    { num: 3, label: 'Verify Values' },
    { num: 4, label: 'Health Insights' },
  ] as const

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
          Understand Your Health Report
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Upload a lab report or enter your values manually to receive a plain-language educational summary.
        </p>
      </div>

      {/* Stepper */}
      <nav aria-label="Report workflow progress" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stages.map((s) => {
          const active = stage === s.num
          const done = stage > s.num
          return (
            <div
              key={s.num}
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[var(--brand-forest)] bg-[var(--bg-sage)] text-[var(--brand-forest)]'
                  : done
                    ? 'border-[var(--status-success)]/40 bg-[var(--bg-card)] text-[var(--status-success)]'
                    : 'border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
              }`}
            >
              <span className="block text-[10px] uppercase tracking-wider">Step {s.num}</span>
              <span>{s.label}</span>
            </div>
          )
        })}
      </nav>

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm font-medium text-[#B42318] dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Stage 1: Privacy & Consent */}
      {stage === 1 && (
        <section className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6 space-y-5">
          <div>
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Privacy &amp; Data Handling</h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Your report is private to your account. You choose whether it is kept only temporarily or saved to your history.
            </p>
          </div>

          <div className="space-y-3">
            <label className="flex items-start gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => { setConsent(e.target.checked); setError(null) }}
                className="mt-1 h-4 w-4 accent-[#245C46]"
              />
              <span className="text-sm text-[var(--text-primary)]">
                <strong>Processing Consent (Required):</strong> Allow Aahar to extract and explain my laboratory values for educational purposes.
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={saveHistory}
                onChange={(e) => setSaveHistory(e.target.checked)}
                className="mt-1 h-4 w-4 accent-[#245C46]"
              />
              <span className="text-sm text-[var(--text-primary)]">
                <strong>Save Report History (Optional):</strong> Keep this report beyond temporary 24-hour retention. You can delete it anytime.
              </span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!consent}
              onClick={() => { setError(null); setStage(2) }}
              className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
            >
              Continue to Add Report
            </button>
          </div>
        </section>
      )}

      {/* Stage 2: Add Report */}
      {stage === 2 && (
        <section className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6 space-y-5">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--bg-muted)] p-1 max-w-md">
            <button
              type="button"
              onClick={() => setEntryMode('upload')}
              className={`min-h-[44px] rounded-[10px] text-sm font-semibold ${entryMode === 'upload' ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
            >
              Upload Report File
            </button>
            <button
              type="button"
              onClick={() => setEntryMode('manual')}
              className={`min-h-[44px] rounded-[10px] text-sm font-semibold ${entryMode === 'manual' ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
            >
              Enter Manually
            </button>
          </div>

          {entryMode === 'upload' ? (
            <div className="space-y-4">
              <label className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--border-color)] bg-[var(--bg-app)] p-8 text-center cursor-pointer hover:border-[var(--brand-forest)]">
                <FileUp className="h-8 w-8 text-[var(--brand-forest)]" />
                <span className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                  {uploadFile ? uploadFile.name : 'Choose a JPG, PNG, or PDF lab report'}
                </span>
                <span className="mt-1 text-xs text-[var(--text-secondary)]">
                  Maximum size: 10 MB • PDF limit: 10 pages
                </span>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.pdf"
                  className="sr-only"
                  onChange={(e) => { setUploadFile(e.target.files?.[0] || null); setError(null) }}
                />
              </label>

              <div className="flex justify-between">
                <button type="button" onClick={() => setStage(1)} className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-sm font-medium">
                  Back
                </button>
                <button
                  type="button"
                  disabled={!uploadFile || uploading}
                  onClick={handleUploadReport}
                  className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
                >
                  {uploading ? 'Extracting values...' : 'Extract & Review Values'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="hidden sm:grid sm:grid-cols-12 gap-2 text-xs font-semibold text-[var(--text-secondary)] px-1">
                <span className="col-span-5">Test Name (Marker)</span>
                <span className="col-span-2">Sign</span>
                <span className="col-span-2">Result</span>
                <span className="col-span-2">Unit</span>
                <span className="col-span-1"></span>
              </div>
              {markers.map((m, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12 items-center">
                  <input
                    value={m.marker_name}
                    onChange={(e) => { const n = [...markers]; n[idx].marker_name = e.target.value; setMarkers(n) }}
                    placeholder="e.g. Hemoglobin"
                    className="sm:col-span-5 min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm"
                  />
                  <select
                    value={m.comparator}
                    onChange={(e) => { const n = [...markers]; n[idx].comparator = e.target.value; setMarkers(n) }}
                    className="sm:col-span-2 min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-2 text-sm"
                  >
                    <option value="=">=</option>
                    <option value="<">&lt;</option>
                    <option value=">">&gt;</option>
                  </select>
                  <input
                    value={m.raw_value}
                    onChange={(e) => { const n = [...markers]; n[idx].raw_value = e.target.value; setMarkers(n) }}
                    placeholder="11.2"
                    className="sm:col-span-2 min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm"
                  />
                  <input
                    value={m.unit}
                    onChange={(e) => { const n = [...markers]; n[idx].unit = e.target.value; setMarkers(n) }}
                    placeholder="g/dL"
                    className="sm:col-span-2 min-h-[44px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm"
                  />
                  <button
                    type="button"
                    aria-label="Remove row"
                    onClick={() => markers.length > 1 && setMarkers(markers.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 inline-flex min-h-[44px] items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:text-[#B42318]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setMarkers([...markers, { marker_name: '', raw_value: '', comparator: '=', numeric_value: null, unit: '' }])}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--border-color)] px-4 text-xs font-semibold"
              >
                <Plus className="h-4 w-4" />
                Add Another Test
              </button>

              <div className="flex justify-between pt-2">
                <button type="button" onClick={() => setStage(1)} className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-sm font-medium">
                  Back
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleManualProceed}
                  className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
                >
                  {uploading ? 'Saving...' : 'Review Values'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Stage 3: Verify Laboratory Values */}
      {stage === 3 && (
        <section className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6 space-y-5">
          <div>
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Verify Your Laboratory Values</h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Check that every test name, number, and unit matches your original report before generating your explanation.
            </p>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--bg-sage)] text-xs font-semibold text-[var(--text-primary)]">
                <tr>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Test Name</th>
                  <th className="px-3 py-2.5">Sign</th>
                  <th className="px-3 py-2.5">Result</th>
                  <th className="px-3 py-2.5">Unit</th>
                  <th className="px-3 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {markers.map((m, idx) => (
                  <tr key={idx} className="border-t border-[var(--border-color)]">
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${m.is_extracted ? 'bg-amber-100 text-[#8A5A12] dark:bg-amber-950/60 dark:text-amber-200' : 'bg-[var(--bg-muted)] text-[var(--text-secondary)]'}`}>
                        {m.is_extracted ? 'Extracted' : 'Manual'}
                      </span>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        value={m.marker_name}
                        onChange={(e) => { const n = [...markers]; n[idx].marker_name = e.target.value; setMarkers(n) }}
                        className="min-h-[40px] w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-app)] px-2.5 text-sm"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <select
                        value={m.comparator}
                        onChange={(e) => { const n = [...markers]; n[idx].comparator = e.target.value; setMarkers(n) }}
                        className="min-h-[40px] rounded-lg border border-[var(--border-color)] bg-[var(--bg-app)] px-2 text-sm"
                      >
                        <option value="=">=</option>
                        <option value="<">&lt;</option>
                        <option value=">">&gt;</option>
                      </select>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        value={m.raw_value}
                        onChange={(e) => { const n = [...markers]; n[idx].raw_value = e.target.value; setMarkers(n) }}
                        className="min-h-[40px] w-24 rounded-lg border border-[var(--border-color)] bg-[var(--bg-app)] px-2.5 text-sm"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        value={m.unit || ''}
                        onChange={(e) => { const n = [...markers]; n[idx].unit = e.target.value; setMarkers(n) }}
                        className="min-h-[40px] w-24 rounded-lg border border-[var(--border-color)] bg-[var(--bg-app)] px-2.5 text-sm"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() => markers.length > 1 && setMarkers(markers.filter((_, i) => i !== idx))}
                        className="text-[var(--text-secondary)] hover:text-[#B42318]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setMarkers([...markers, { marker_name: '', raw_value: '', comparator: '=', numeric_value: null, unit: '', is_extracted: false }])}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[var(--border-color)] px-4 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" />
              Add Row
            </button>
            <button
              type="button"
              disabled={interpreting}
              onClick={handleConfirmAndExplain}
              className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
            >
              {interpreting ? 'Generating Insights...' : 'Confirm Values and Explain'}
            </button>
          </div>
        </section>
      )}

      {/* Stage 4: Health Insights Dashboard */}
      {stage === 4 && (
        <div className="space-y-6">
          {/* Summary Counts */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Markers Reviewed</p>
              <p className="mt-1 text-2xl font-extrabold text-[var(--text-primary)]">{reviewedCount}</p>
            </div>
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Within Range</p>
              <p className="mt-1 text-2xl font-extrabold text-[#2E7D52]">{normalCount}</p>
            </div>
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Outside Range</p>
              <p className="mt-1 text-2xl font-extrabold text-[#B7791F]">{outsideCount}</p>
            </div>
            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4">
              <p className="text-xs text-[var(--text-secondary)]">Unclassified</p>
              <p className="mt-1 text-2xl font-extrabold text-[var(--text-secondary)]">{unclassifiedCount}</p>
            </div>
          </div>

          {/* Escalation Notice */}
          {escalationMsg && (
            <div
              role="alert"
              className={`flex items-start gap-3 rounded-2xl border p-4 text-sm font-medium ${
                escalationLevel === 'CRITICAL_FIXED'
                  ? 'border-red-400 bg-red-50 text-[#B42318] dark:border-red-800 dark:bg-red-950/60 dark:text-red-200'
                  : 'border-amber-400 bg-amber-50 text-[#8A5A12] dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
              }`}
            >
              <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
              <p>{escalationMsg}</p>
            </div>
          )}

          {/* Individual Marker Cards — Outside Range first; Normal/Unclassified behind toggle */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                {showAllMarkers
                  ? `All Reviewed Markers (${detMarkers.length})`
                  : `Markers Outside Reference Range (${outsideCount})`}
              </h3>
              {(normalCount > 0 || unclassifiedCount > 0) && (
                <button
                  type="button"
                  onClick={() => setShowAllMarkers((s) => !s)}
                  className="min-h-[40px] rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
                >
                  {showAllMarkers
                    ? 'Show Outside-Range Only'
                    : `Show All ${detMarkers.length} Markers (${normalCount} normal, ${unclassifiedCount} unclassified)`}
                </button>
              )}
            </div>

            {!showAllMarkers && outsideCount === 0 ? (
              <div className="rounded-2xl border border-emerald-300 bg-[var(--bg-sage)]/50 p-4 text-sm text-[var(--brand-forest)]">
                No markers were flagged outside the reference range under the current rules.
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {(showAllMarkers
                  ? detMarkers
                  : detMarkers.filter((m) => ['LOW', 'HIGH', 'CRITICAL'].includes(m.classification))
                ).map((m, idx) => {
              const cls = m.classification
              const badgeStyle =
                cls === 'NORMAL'
                  ? 'bg-emerald-100 text-[#2E7D52] dark:bg-emerald-950/70 dark:text-emerald-300'
                  : cls === 'CRITICAL'
                    ? 'bg-red-100 text-[#B42318] dark:bg-red-950/70 dark:text-red-300'
                    : cls === 'LOW' || cls === 'HIGH'
                      ? 'bg-amber-100 text-[#B7791F] dark:bg-amber-950/70 dark:text-amber-300'
                      : 'bg-[var(--bg-muted)] text-[var(--text-secondary)]'

              const hasBounds = typeof m.ref_low === 'number' && typeof m.ref_high === 'number' && typeof m.numeric_value === 'number'
              const pct = hasBounds
                ? Math.max(0, Math.min(100, ((m.numeric_value! - m.ref_low! * 0.5) / (m.ref_high! * 1.5 - m.ref_low! * 0.5)) * 100))
                : null

              return (
                <div key={idx} className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-base font-bold text-[var(--text-primary)]">{m.marker_name}</h4>
                      <p className="text-lg font-extrabold text-[var(--text-primary)]">
                        {m.raw_value} <span className="text-sm font-medium text-[var(--text-secondary)]">{m.unit || ''}</span>
                      </p>
                    </div>
                    <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${badgeStyle}`}>
                      {cls === 'NORMAL' && <CheckCircle2 className="h-3.5 w-3.5" />}
                      {(cls === 'LOW' || cls === 'HIGH' || cls === 'CRITICAL') && <AlertCircle className="h-3.5 w-3.5" />}
                      {cls === 'UNCLASSIFIED' && <HelpCircle className="h-3.5 w-3.5" />}
                      {cls}
                    </span>
                  </div>

                  {hasBounds && pct !== null && (
                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full bg-[var(--bg-muted)] relative overflow-hidden">
                        <div
                          className={`h-full rounded-full ${cls === 'NORMAL' ? 'bg-[#2E7D52]' : cls === 'CRITICAL' ? 'bg-[#B42318]' : 'bg-[#B7791F]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Reference interval (demo): {m.ref_low} – {m.ref_high} {m.unit}
                      </p>
                    </div>
                  )}

                  {m.reason && <p className="text-xs text-[var(--text-secondary)]">{m.reason}</p>}
                </div>
              )
            })}
              </div>
            )}
          </div>

          {/* Sanitized Markdown Explanation */}
          {aiExplanation && (
            <section className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--brand-forest)]">
                <Sparkles className="h-4 w-4" />
                <span>Plain-Language Educational Summary</span>
              </div>
              <MarkdownView content={aiExplanation} />
              {disclaimer && (
                <p className="border-t border-[var(--border-color)] pt-3 text-xs text-[var(--text-secondary)]">
                  {disclaimer}
                </p>
              )}
            </section>
          )}

          {/* RAG Recommended Cultural Foods & Recipes */}
          {(ragLoading || ragSummary || ragRecipes.length > 0) && (
            <section className="space-y-4 rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-base font-bold text-[var(--brand-forest)]">
                  <Sparkles className="h-4 w-4" />
                  <span>Traditional Food &amp; Recipe Recommendations (Educational)</span>
                </div>
                <span className="rounded-full bg-[var(--bg-sage)] px-3 py-0.5 text-[11px] font-semibold text-[var(--brand-forest)]">
                  Cultural Heritage • Not Treatment
                </span>
              </div>

              {ragLoading ? (
                <div className="space-y-2 animate-pulse">
                  <div className="h-4 w-2/3 rounded bg-[var(--bg-muted)]" />
                  <div className="h-4 w-full rounded bg-[var(--bg-muted)]" />
                </div>
              ) : (
                <>
                  {ragSummary && <MarkdownView content={ragSummary} />}
                  {ragRecipes.length > 0 && (
                    <div className="grid gap-4 pt-2 sm:grid-cols-2">
                      {ragRecipes.map((r) => (
                        <RecipeCard key={r.id} recipe={r} onView={setSelectedRecipe} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* Bottom Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => navigate('/explore')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)]"
            >
              <Sparkles className="h-4 w-4" />
              Explore Traditional Cultural Foods
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-red-300 px-4 text-sm font-semibold text-[#B42318] hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-4 w-4" />
              Delete Report
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete this health report?"
        message="This will permanently remove your report, extracted values, and interpretation from active storage."
        confirmLabel="Yes, Delete Report"
        destructive={true}
        loading={deleting}
        onConfirm={handleDeleteReport}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <RecipeDetailDrawer
        recipe={selectedRecipe}
        onClose={() => setSelectedRecipe(null)}
      />
    </div>
  )
}
