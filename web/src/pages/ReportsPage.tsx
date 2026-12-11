import { useState } from 'react'
import { apiFetch } from '../lib/api'
import { evaluateMarkersOffline, type EvaluationResult, type RuleBundle } from '../lib/rules'

const DEMO_BUNDLE: RuleBundle = {
  version_tag: 'demo-rules-v1.0.0',
  is_demo_only: true,
  clinical_approval_status: 'UNAPPROVED_DEMO_ONLY',
  valid_until: '2027-12-31T23:59:59Z',
  disclaimer:
    'DEMONSTRATION ONLY: These thresholds are unapproved synthetic demo rules for software testing, not clinical guidance.',
  escalation_texts: {
    CRITICAL_FIXED:
      'CRITICAL VALUE ALERT (Demo): One or more verified markers fall outside critical safety bounds. Please seek urgent evaluation from a qualified healthcare professional or emergency service. Traditional food practices must not be used as treatment.',
    ABNORMAL_REFERRAL:
      'ABNORMAL VALUE NOTICE (Demo): One or more verified markers are outside the reference range. Please discuss these results with a qualified doctor. Remedy suggestions are suppressed for abnormal values.',
  },
  markers: {
    hemoglobin: { display_name: 'Hemoglobin', allowed_units: ['g/dl'], critical_low: 7.0, low: 12.0, high: 17.5, critical_high: 20.0 },
    'fasting blood glucose': { display_name: 'Fasting Blood Glucose', allowed_units: ['mg/dl'], critical_low: 54.0, low: 70.0, high: 99.0, critical_high: 250.0 },
    'vitamin d': { display_name: 'Vitamin D (25-OH)', allowed_units: ['ng/ml'], critical_low: 10.0, low: 30.0, high: 100.0, critical_high: 150.0 },
  },
}

export default function ReportsPage({ token }: { token: string | null }) {
  const [processingConsent, setProcessingConsent] = useState(false)
  const [saveHistoryConsent, setSaveHistoryConsent] = useState(false)
  const [markerName, setMarkerName] = useState('Hemoglobin')
  const [rawValue, setRawValue] = useState('11.2')
  const [unit, setUnit] = useState('g/dL')
  const [comparator, setComparator] = useState('=')
  const [reportId, setReportId] = useState<string | null>(null)
  const [revision, setRevision] = useState(1)
  const [status, setStatus] = useState<string | null>(null)
  const [detResult, setDetResult] = useState<EvaluationResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function submitManual(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const numeric = comparator === '=' && !Number.isNaN(Number(rawValue)) ? Number(rawValue) : null

    if (!navigator.onLine) {
      // Offline manual-entry rule evaluation using shared golden bundle (in-memory only)
      const offlineRes = evaluateMarkersOffline(
        [{ marker_name: markerName, raw_value: rawValue, comparator, numeric_value: numeric, unit }],
        DEMO_BUNDLE,
      )
      setDetResult(offlineRes)
      setStatus('OFFLINE_DEMO_EVALUATED (In-Memory Only)')
      return
    }

    if (!token) {
      setError('Please select a Demo User in the top bar to test authenticated report endpoints.')
      return
    }

    try {
      const res = await apiFetch<{ report_id: string; status: string; revision: number }>('/report/manual', {
        method: 'POST',
        token,
        body: JSON.stringify({
          processing_consent: processingConsent,
          save_history_consent: saveHistoryConsent,
          markers: [
            {
              marker_name: markerName,
              raw_value: rawValue,
              comparator,
              numeric_value: numeric,
              unit,
            },
          ],
        }),
      })
      setReportId(res.report_id)
      setRevision(res.revision)
      setStatus(res.status)
      setDetResult(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create report')
    }
  }

  async function verifyAndInterpret() {
    if (!reportId || !token) return
    setError(null)
    try {
      const v = await apiFetch<{ revision: number; verified_revision: number; status: string }>(
        `/report/${reportId}/verify`,
        {
          method: 'PUT',
          token,
          body: JSON.stringify({ expected_revision: revision, confirm_verified: true }),
        },
      )
      setRevision(v.revision)
      setStatus(v.status)

      const interp = await apiFetch<{ status: string; deterministic: EvaluationResult }>('/report/interpret', {
        method: 'POST',
        token,
        body: JSON.stringify({ report_id: reportId, verified_revision: v.verified_revision }),
      })
      setStatus(interp.status)
      setDetResult(interp.deterministic)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification or interpretation failed')
    }
  }

  async function deleteReport() {
    if (!reportId || !token) return
    setError(null)
    try {
      await apiFetch('/report/delete', {
        method: 'POST',
        token,
        body: JSON.stringify({ report_id: reportId }),
      })
      setReportId(null)
      setStatus('DELETED')
      setDetResult(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Health Report Interpreter</h1>
        <p className="text-xs text-slate-400">
          Use synthetic, non-personal values only. Deterministic demo rules run independently of AI.
        </p>
      </div>

      <form onSubmit={submitManual} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="space-y-2 text-xs text-slate-300">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={processingConsent} onChange={(e) => setProcessingConsent(e.target.checked)} />
            <span>
              <strong>Processing Consent (Required):</strong> I consent to temporary processing of these synthetic marker values.
            </span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={saveHistoryConsent} onChange={(e) => setSaveHistoryConsent(e.target.checked)} />
            <span>
              <strong>Save History Consent (Optional):</strong> Store this report beyond temporary 24-hour retention.
            </span>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <input
            value={markerName}
            onChange={(e) => setMarkerName(e.target.value)}
            placeholder="Marker (e.g. Hemoglobin)"
            className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <select
            value={comparator}
            onChange={(e) => setComparator(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="=">=</option>
            <option value="<">&lt;</option>
            <option value=">">&gt;</option>
          </select>
          <input
            value={rawValue}
            onChange={(e) => setRawValue(e.target.value)}
            placeholder="Value (e.g. 6.2)"
            className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <input
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="Unit (e.g. g/dL)"
            className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500">
            Submit Manual Markers
          </button>
          {reportId && status === 'NEEDS_VERIFICATION' && (
            <button
              type="button"
              onClick={verifyAndInterpret}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
            >
              Verify &amp; Interpret
            </button>
          )}
          {reportId && (
            <button
              type="button"
              onClick={deleteReport}
              className="rounded-lg border border-rose-700 bg-rose-950/60 px-4 py-2 text-sm font-medium text-rose-200 hover:bg-rose-900/60"
            >
              Delete Report
            </button>
          )}
        </div>
      </form>

      {error && <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</div>}
      {status && <p className="text-xs text-slate-300">Report Status: <strong>{status}</strong> {reportId ? `(ID: ${reportId}, rev ${revision})` : ''}</p>}

      {detResult && (
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
          <p className="text-xs text-amber-300">{detResult.disclaimer} (Rule: {detResult.rule_version_tag})</p>
          {detResult.escalation_message && (
            <div
              className={`rounded-lg border p-4 text-sm font-medium ${
                detResult.escalation_level === 'CRITICAL_FIXED'
                  ? 'border-rose-500 bg-rose-950/80 text-rose-100'
                  : 'border-amber-500 bg-amber-950/60 text-amber-100'
              }`}
            >
              {detResult.escalation_message}
            </div>
          )}
          <div className="space-y-2">
            {detResult.markers.map((m, i) => (
              <div key={i} className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm">
                <span>{m.marker_name}: <strong>{m.raw_value}</strong> {m.unit || ''}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                  {m.classification}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
