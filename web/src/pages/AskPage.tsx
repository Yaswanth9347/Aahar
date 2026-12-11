import { useEffect, useState } from 'react'
import { apiFetch } from '../lib/api'
import { offlineDb, type QueuedQuestion, type SavedAnswer } from '../lib/db'
import { STRINGS, type Lang } from '../lib/i18n'

interface AskResponse {
  answer_id: string
  status: 'answered' | 'no_context' | 'refused' | 'unavailable'
  answer: string
  citations: Array<{
    entry_id: string
    source_id: string
    entry_version: number
    title: string
    source_citation: string
  }>
  provider: string | null
  model: string | null
  is_mock_provider?: boolean
}

export default function AskPage({
  lang,
  scopeKey,
}: {
  lang: Lang
  scopeKey: string
}) {
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<AskResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [queued, setQueued] = useState<QueuedQuestion[]>([])
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([])
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null)
  const [consentLocalQueue, setConsentLocalQueue] = useState(false)

  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)

  async function refreshLocal() {
    setQueued(await offlineDb.questionQueue.where('scope_key').equals(scopeKey).toArray())
    setSavedAnswers(await offlineDb.savedAnswers.where('scope_key').equals(scopeKey).toArray())
  }

  useEffect(() => {
    refreshLocal()
  }, [scopeKey])

  // Sync queued questions when back online
  useEffect(() => {
    async function syncQueue() {
      if (!navigator.onLine) return
      const items = await offlineDb.questionQueue.where('scope_key').equals(scopeKey).toArray()
      for (const item of items) {
        if (item.attempts >= 3) continue
        try {
          const res = await apiFetch<AskResponse>('/ask', {
            method: 'POST',
            body: JSON.stringify({ question: item.question, language: item.language, session_id: scopeKey }),
          })
          if (item.id !== undefined) await offlineDb.questionQueue.delete(item.id)
          if (res.status === 'answered') {
            await offlineDb.savedAnswers.put({
              answer_id: res.answer_id,
              scope_key: scopeKey,
              question: item.question,
              language: item.language,
              answer: res.answer,
              citations: res.citations,
              created_at: new Date().toISOString(),
            })
          }
        } catch {
          if (item.id !== undefined) {
            await offlineDb.questionQueue.update(item.id, { attempts: item.attempts + 1, status: 'failed' })
          }
        }
      }
      refreshLocal()
    }
    window.addEventListener('online', syncQueue)
    syncQueue()
    return () => window.removeEventListener('online', syncQueue)
  }, [scopeKey])

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault()
    if (!question.trim()) return
    setError(null)
    setFeedbackMsg(null)

    if (!navigator.onLine) {
      if (!consentLocalQueue) {
        setError('You are offline. Check the consent box below to save this question locally for later sync.')
        return
      }
      await offlineDb.questionQueue.add({
        scope_key: scopeKey,
        request_id: crypto.randomUUID(),
        question: question.trim(),
        language: lang,
        status: 'queued',
        attempts: 0,
        created_at: new Date().toISOString(),
      })
      setQuestion('')
      refreshLocal()
      return
    }

    setLoading(true)
    try {
      const res = await apiFetch<AskResponse>('/ask', {
        method: 'POST',
        body: JSON.stringify({ question: question.trim(), language: lang, session_id: scopeKey }),
      })
      setResult(res)
      if (res.status === 'answered') {
        await offlineDb.savedAnswers.put({
          answer_id: res.answer_id,
          scope_key: scopeKey,
          question: question.trim(),
          language: lang,
          answer: res.answer,
          citations: res.citations,
          created_at: new Date().toISOString(),
        })
        refreshLocal()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Q&A request failed')
    } finally {
      setLoading(false)
    }
  }

  function startVoiceInput() {
    if (!speechSupported) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    const rec = new SR()
    rec.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'
    rec.interimResults = false
    setListening(true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (ev: any) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || ''
      setQuestion((prev) => (prev ? `${prev} ${transcript}` : transcript))
      setListening(false)
    }
    rec.onerror = () => setListening(false)
    rec.onend = () => setListening(false)
    rec.start()
  }

  function readAloud(text: string) {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(text)
    utter.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'
    utter.onend = () => setSpeaking(false)
    setSpeaking(true)
    window.speechSynthesis.speak(utter)
  }

  function stopReading() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    setSpeaking(false)
  }

  async function sendFeedback(helpful: boolean | null, flagged: boolean) {
    if (!result) return
    await apiFetch('/ask/feedback', {
      method: 'POST',
      body: JSON.stringify({
        answer_id: result.answer_id,
        helpful,
        flagged_unsafe_or_wrong: flagged,
      }),
    })
    setFeedbackMsg(flagged ? 'Flagged for admin review.' : 'Feedback recorded.')
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">{STRINGS[lang].navAsk}</h1>
        <p className="text-xs text-slate-400">
          Grounded in approved library entries only. Cultural practices are educational, never medical treatment.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {(lang === 'hi'
            ? ['आंवला के बारे में बताएं', 'रागी में कौन से पोषक तत्व हैं?', 'रागी अंबली कैसे बनाते हैं?']
            : ['What are the nutrients in Ragi?', 'How is Fermented Ragi Ambali prepared?', 'Tell me about Drumstick Leaves (Moringa)']
          ).map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => setQuestion(sample)}
              className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-emerald-300 hover:bg-slate-800"
            >
              {sample}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleAsk} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <textarea
          rows={3}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={STRINGS[lang].askPlaceholder}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-white placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {speechSupported ? (
              <button
                type="button"
                onClick={startVoiceInput}
                disabled={listening}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
              >
                {listening ? STRINGS[lang].voiceStop : STRINGS[lang].voiceStart}
              </button>
            ) : (
              <span className="text-xs text-slate-500">Browser voice input unavailable; use text input.</span>
            )}
          </div>
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {loading ? 'Thinking...' : STRINGS[lang].askButton}
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={consentLocalQueue}
            onChange={(e) => setConsentLocalQueue(e.target.checked)}
          />
          Allow saving my question in local device storage if offline (do not enter private medical details).
        </label>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
              Status: {result.status}
              {result.provider ? ` • ${result.provider} (${result.model})` : ''}
              {result.is_mock_provider ? ' [DEMO ADAPTER]' : ''}
            </span>
            <div className="flex items-center gap-2">
              {!speaking ? (
                <button
                  onClick={() => readAloud(result.answer)}
                  className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                >
                  {STRINGS[lang].readAloud}
                </button>
              ) : (
                <button
                  onClick={stopReading}
                  className="rounded border border-rose-700 bg-rose-950 px-2.5 py-1 text-xs text-rose-200"
                >
                  {STRINGS[lang].stopReading}
                </button>
              )}
            </div>
          </div>

          <p className="text-sm leading-relaxed text-slate-100">{result.answer}</p>

          {result.citations.length > 0 && (
            <div className="border-t border-slate-800 pt-3">
              <h3 className="text-xs font-semibold text-slate-400 mb-1">Citations</h3>
              <ul className="space-y-1 text-xs text-emerald-300">
                {result.citations.map((c) => (
                  <li key={c.entry_id}>
                    • {c.title} (v{c.entry_version}) — {c.source_citation}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center gap-2 pt-2 text-xs">
            <button onClick={() => sendFeedback(true, false)} className="rounded border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800">
              Helpful
            </button>
            <button onClick={() => sendFeedback(false, false)} className="rounded border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800">
              Not helpful
            </button>
            <button onClick={() => sendFeedback(null, true)} className="rounded border border-rose-800/60 px-2.5 py-1 text-rose-300 hover:bg-rose-950/50">
              Report unsafe / wrong
            </button>
            {feedbackMsg && <span className="text-emerald-300">{feedbackMsg}</span>}
          </div>
        </div>
      )}

      {queued.length > 0 && (
        <div className="rounded-xl border border-amber-700/40 bg-amber-950/20 p-4">
          <h3 className="text-sm font-semibold text-amber-300">Offline Question Queue ({queued.length})</h3>
          <ul className="mt-2 space-y-1 text-xs text-slate-300">
            {queued.map((q) => (
              <li key={q.request_id}>• [{q.status}] {q.question}</li>
            ))}
          </ul>
        </div>
      )}

      {savedAnswers.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
          <h3 className="text-sm font-semibold text-white">Saved Offline Answers ({savedAnswers.length})</h3>
          <div className="mt-2 space-y-2">
            {savedAnswers.map((sa) => (
              <div key={sa.answer_id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
                <p className="font-medium text-emerald-300">{sa.question}</p>
                <p className="mt-1 text-slate-300">{sa.answer}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
