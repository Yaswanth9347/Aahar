import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../lib/api'
import PublicModulePage from './PublicModulePage'

interface MyContrib {
  id: string
  title: string
  status: string
}

export default function TribalModulePage({ token }: { token: string }) {
  const [section, setSection] = useState<'contribute' | 'public'>('contribute')
  const [title, setTitle] = useState('')
  const [localNames, setLocalNames] = useState('')
  const [region, setRegion] = useState('')
  const [language, setLanguage] = useState('')
  const [ingredients, setIngredients] = useState('')
  const [method, setMethod] = useState('')
  const [description, setDescription] = useState('')
  const [attribution, setAttribution] = useState<'individual' | 'community' | 'anonymous'>('community')
  const [consent, setConsent] = useState(false)
  const [imageKey, setImageKey] = useState<string | null>(null)
  const [voiceKey, setVoiceKey] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const [mine, setMine] = useState<MyContrib[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const mediaRecRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  async function loadMine() {
    try {
      const res = await apiFetch<{ contributions: MyContrib[] }>('/contribute', { token })
      setMine(res.contributions)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadMine()
    const timer = setInterval(loadMine, 10000)
    const onFocus = () => loadMine()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [token])

  async function uploadMediaFile(file: File | Blob, kind: 'image' | 'audio', filename: string) {
    const fd = new FormData()
    fd.append('file', file, filename)
    const res = await apiFetch<{ object_key: string }>(`/contribute/media?media_kind=${kind}`, {
      method: 'POST',
      token,
      body: fd,
    })
    if (kind === 'image') setImageKey(res.object_key)
    else setVoiceKey(res.object_key)
  }

  async function toggleRecording() {
    if (recording && mediaRecRef.current) {
      mediaRecRef.current.stop()
      setRecording(false)
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      chunksRef.current = []
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      rec.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' })
        stream.getTracks().forEach((t) => t.stop())
        await uploadMediaFile(blob, 'audio', 'voice-note.webm')
      }
      rec.start()
      mediaRecRef.current = rec
      setRecording(true)
    } catch {
      setError('Microphone permission denied or unavailable. You can attach an audio file instead.')
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setMsg(null)
    try {
      const res = await apiFetch<{ id: string; status: string }>('/contribute', {
        method: 'POST',
        token,
        body: JSON.stringify({
          title,
          local_names: localNames.split(',').map((s) => s.trim()).filter(Boolean),
          region,
          language: language || 'en',
          kind: 'recipe',
          description,
          ingredients: ingredients.split(',').map((s) => s.trim()).filter(Boolean),
          method,
          media_object_key: imageKey,
          voice_object_key: voiceKey,
          attribution_choice: attribution,
          informed_consent: consent,
        }),
      })
      setMsg(`Submitted (${res.status}). Pending Admin approval before publishing to RAG.`)
      setTitle('')
      setDescription('')
      setIngredients('')
      setMethod('')
      setImageKey(null)
      setVoiceKey(null)
      loadMine()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed')
    }
  }

  async function withdraw(id: string) {
    await apiFetch(`/contribute/${id}/withdraw`, { method: 'POST', token })
    loadMine()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setSection('contribute')} className={`rounded-lg px-4 py-2 text-sm font-medium ${section === 'contribute' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          Upload New Recipe &amp; Voice Note
        </button>
        <button onClick={() => setSection('public')} className={`rounded-lg px-4 py-2 text-sm font-medium ${section === 'public' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`}>
          General Public Features (RAG &amp; Reports)
        </button>
      </div>

      {section === 'public' ? (
        <PublicModulePage token={token} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <form onSubmit={handleSubmit} className="lg:col-span-2 space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="text-lg font-semibold text-white">Submit Traditional Recipe</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Recipe Name" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              <input value={localNames} onChange={(e) => setLocalNames(e.target.value)} placeholder="Local Name(s)" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              <input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="Region (e.g. Jharkhand, Assam)" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
              <input value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="Language (e.g. Mundari, Assamese)" className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            </div>
            <input value={ingredients} onChange={(e) => setIngredients(e.target.value)} placeholder="Ingredients (comma-separated)" className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            <textarea rows={2} value={method} onChange={(e) => setMethod(e.target.value)} placeholder="Preparation method..." className="w-full rounded border border-slate-700 bg-slate-950 p-3 text-sm text-white" />
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} required placeholder="Cultural context & summary..." className="w-full rounded border border-slate-700 bg-slate-950 p-3 text-sm text-white" />

            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Recipe Image (optional)</label>
                <input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMediaFile(f, 'image', f.name) }} />
                {imageKey && <p className="mt-1 text-emerald-400">Image attached</p>}
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Voice Note (record or upload audio)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={toggleRecording} className={`rounded px-2.5 py-1 font-medium ${recording ? 'bg-rose-600 text-white' : 'bg-slate-800 text-emerald-300 hover:bg-slate-700'}`}>
                    {recording ? 'Stop Recording' : 'Record Voice Note'}
                  </button>
                  <input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMediaFile(f, 'audio', f.name) }} className="max-w-[160px]" />
                </div>
                {voiceKey && <p className="mt-1 text-emerald-400">Voice note attached</p>}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 items-center">
              <select value={attribution} onChange={(e) => setAttribution(e.target.value as typeof attribution)} className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white">
                <option value="community">Credit: Community</option>
                <option value="individual">Credit: Named Individual</option>
                <option value="anonymous">Credit: Anonymous</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                I consent to sharing this recipe &amp; voice note.
              </label>
            </div>

            <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500">
              Submit Recipe for Review
            </button>
            {msg && <p className="text-xs text-emerald-300">{msg}</p>}
            {error && <p className="text-xs text-rose-300">{error}</p>}
          </form>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
            <h3 className="text-sm font-semibold text-white">My Submissions ({mine.length})</h3>
            {mine.map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded border border-slate-800 bg-slate-950 p-2.5 text-xs">
                <div>
                  <p className="font-medium text-white">{m.title}</p>
                  <p className="text-slate-400">{m.status}</p>
                </div>
                {m.status !== 'WITHDRAWN' && (
                  <button onClick={() => withdraw(m.id)} className="rounded border border-rose-700 px-2 py-1 text-rose-300 hover:bg-rose-950">
                    Withdraw
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
