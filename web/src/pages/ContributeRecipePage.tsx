import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CheckCircle2,
  ImagePlus,
  Mic,
  Plus,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { apiFetch } from '../lib/api'

export default function ContributeRecipePage({
  token,
  onSubmitted,
}: {
  token: string
  onSubmitted?: () => void
}) {
  const navigate = useNavigate()
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)

  // Step 1: Basic Info
  const [title, setTitle] = useState('')
  const [localNames, setLocalNames] = useState('')
  const [region, setRegion] = useState('')
  const [language, setLanguage] = useState('')

  // Step 2: Recipe & Cultural Details
  const [ingredientInput, setIngredientInput] = useState('')
  const [ingredients, setIngredients] = useState<string[]>([])
  const [method, setMethod] = useState('')
  const [description, setDescription] = useState('')

  // Step 3: Images & Voice
  const [imageKey, setImageKey] = useState<string | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [voiceKey, setVoiceKey] = useState<string | null>(null)
  const [audioPreview, setAudioPreview] = useState<string | null>(null)
  const [uploadingMedia, setUploadingMedia] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [micError, setMicError] = useState<string | null>(null)

  // Step 4: Review & Consent
  const [attribution, setAttribution] = useState<'community' | 'individual' | 'anonymous'>('community')
  const [consent, setConsent] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const mediaRecRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      if (imagePreview) URL.revokeObjectURL(imagePreview)
      if (audioPreview) URL.revokeObjectURL(audioPreview)
    }
  }, [imagePreview, audioPreview])

  function addIngredientChip() {
    const val = ingredientInput.trim()
    if (!val) return
    if (!ingredients.includes(val)) {
      setIngredients([...ingredients, val])
    }
    setIngredientInput('')
  }

  async function uploadMediaFile(file: File | Blob, kind: 'image' | 'audio', filename: string) {
    setError(null)
    setMicError(null)
    setUploadingMedia(true)
    try {
      const fd = new FormData()
      fd.append('file', file, filename)
      const res = await apiFetch<{ object_key: string }>(`/contribute/media?media_kind=${kind}`, {
        method: 'POST',
        token,
        body: fd,
      })
      const localUrl = URL.createObjectURL(file)
      if (kind === 'image') {
        if (imagePreview) URL.revokeObjectURL(imagePreview)
        setImageKey(res.object_key)
        setImagePreview(localUrl)
      } else {
        if (audioPreview) URL.revokeObjectURL(audioPreview)
        setVoiceKey(res.object_key)
        setAudioPreview(localUrl)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Media upload failed (max 10 MB).'
      if (kind === 'audio') setMicError(msg)
      else setError(msg)
    } finally {
      setUploadingMedia(false)
    }
  }

  async function toggleRecording() {
    setMicError(null)
    if (recording && mediaRecRef.current) {
      mediaRecRef.current.stop()
      setRecording(false)
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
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
      setRecordSeconds(0)
      setRecording(true)
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000)
    } catch {
      setMicError('Microphone permission was denied or unavailable. You can attach an audio file instead.')
    }
  }

  function validateStepAndNext(nextStep: 2 | 3 | 4) {
    setError(null)
    if (step === 1 && !title.trim()) {
      setError('Please enter a recipe name before continuing.')
      return
    }
    if (step === 2 && !description.trim()) {
      setError('Please enter a cultural context or traditional knowledge summary.')
      return
    }
    setStep(nextStep)
  }

  async function handleSubmit() {
    if (!consent) {
      setError('Informed consent is required before submitting your contribution.')
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      await apiFetch<{ id: string; status: string }>('/contribute', {
        method: 'POST',
        token,
        body: JSON.stringify({
          title: title.trim(),
          local_names: localNames.split(',').map((s) => s.trim()).filter(Boolean),
          region: region.trim() || undefined,
          language: language.trim() || 'en',
          kind: 'recipe',
          description: description.trim(),
          ingredients: ingredients.length > 0 ? ingredients : ingredientInput.split(',').map((s) => s.trim()).filter(Boolean),
          method: method.trim() || undefined,
          media_object_key: imageKey,
          voice_object_key: voiceKey,
          attribution_choice: attribution,
          informed_consent: true,
        }),
      })
      setSuccessMsg('Thank you! Your recipe has been submitted for moderator review.')
      onSubmitted?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit recipe right now.')
    } finally {
      setSubmitting(false)
    }
  }

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`

  const stepLabels = [
    { n: 1, t: 'Basic Info' },
    { n: 2, t: 'Recipe & Context' },
    { n: 3, t: 'Images & Voice' },
    { n: 4, t: 'Review & Consent' },
  ] as const

  if (successMsg) {
    return (
      <div className="mx-auto max-w-2xl rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-8 text-center space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--bg-sage)] text-[var(--status-success)]">
          <CheckCircle2 className="h-7 w-7" />
        </div>
        <h2 className="text-2xl font-bold text-[var(--text-primary)]">{successMsg}</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          Your submission stays private while pending review. You can track its status or withdraw it anytime in My Submissions.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => navigate('/submissions')}
            className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-5 text-sm font-semibold text-white"
          >
            View My Submissions
          </button>
          <button
            type="button"
            onClick={() => {
              setSuccessMsg(null)
              setStep(1)
              setTitle('')
              setLocalNames('')
              setDescription('')
              setIngredients([])
              setMethod('')
              setImageKey(null)
              setImagePreview(null)
              setVoiceKey(null)
              setAudioPreview(null)
              setConsent(false)
            }}
            className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-sm font-medium"
          >
            Share Another Recipe
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-[var(--text-primary)] sm:text-[30px]">
          Share Your Traditional Knowledge
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Preserve your community&apos;s traditional food knowledge for future generations.
        </p>
      </div>

      {/* Stepper */}
      <nav aria-label="Contribution progress" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stepLabels.map((s) => (
          <div
            key={s.n}
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              step === s.n
                ? 'border-[var(--brand-forest)] bg-[var(--bg-sage)] text-[var(--brand-forest)]'
                : step > s.n
                  ? 'border-[var(--status-success)]/40 bg-[var(--bg-card)] text-[var(--status-success)]'
                  : 'border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
            }`}
          >
            <span className="block text-[10px] uppercase">Step {s.n}</span>
            <span>{s.t}</span>
          </div>
        ))}
      </nav>

      {error && (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm font-medium text-[#B42318] dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="rounded-[20px] border border-[var(--border-color)] bg-[var(--bg-card)] p-6 space-y-5">
        {step === 1 && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Step 1 — Basic Information</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="c-title" className="block text-xs font-semibold mb-1.5">Recipe Name *</label>
                <input id="c-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Handia Rice Porridge" className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm" />
              </div>
              <div>
                <label htmlFor="c-local" className="block text-xs font-semibold mb-1.5">Local Names (comma-separated)</label>
                <input id="c-local" value={localNames} onChange={(e) => setLocalNames(e.target.value)} placeholder="e.g. हंडिया, Diya-Bhat" className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm" />
              </div>
              <div>
                <label htmlFor="c-region" className="block text-xs font-semibold mb-1.5">Region / State</label>
                <input id="c-region" value={region} onChange={(e) => setRegion(e.target.value)} placeholder="e.g. Jharkhand, Assam" className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm" />
              </div>
              <div>
                <label htmlFor="c-lang" className="block text-xs font-semibold mb-1.5">Language</label>
                <input id="c-lang" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. Santali / Hindi" className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm" />
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button type="button" onClick={() => validateStepAndNext(2)} className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white">
                Continue
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Step 2 — Recipe &amp; Cultural Details</h3>
            <div>
              <label htmlFor="c-ing" className="block text-xs font-semibold mb-1.5">Ingredients</label>
              <div className="flex gap-2">
                <input
                  id="c-ing"
                  value={ingredientInput}
                  onChange={(e) => setIngredientInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addIngredientChip() } }}
                  placeholder="Type an ingredient and press Add..."
                  className="min-h-[44px] flex-1 rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm"
                />
                <button type="button" onClick={addIngredientChip} className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--border-color)] px-4 text-xs font-semibold">
                  <Plus className="h-4 w-4" /> Add
                </button>
              </div>
              {ingredients.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {ingredients.map((ing) => (
                    <span key={ing} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-sage)] px-3 py-1 text-xs font-medium text-[var(--brand-forest)]">
                      {ing}
                      <button type="button" aria-label={`Remove ${ing}`} onClick={() => setIngredients(ingredients.filter((x) => x !== ing))}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="c-method" className="block text-xs font-semibold mb-1.5">Preparation Instructions</label>
              <textarea id="c-method" rows={3} value={method} onChange={(e) => setMethod(e.target.value)} placeholder="Describe the step-by-step traditional preparation..." className="w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] p-3 text-sm" />
            </div>

            <div>
              <label htmlFor="c-desc" className="block text-xs font-semibold mb-1.5">Cultural Context &amp; Traditional Knowledge Summary *</label>
              <textarea id="c-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="When is it prepared, and what cultural meaning does it hold?" className="w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] p-3 text-sm" />
            </div>

            <div className="flex justify-between pt-2">
              <button type="button" onClick={() => setStep(1)} className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-sm font-medium">
                Previous
              </button>
              <button type="button" onClick={() => validateStepAndNext(3)} className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white">
                Continue
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Step 3 — Images &amp; Voice Note (Optional)</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Supported formats: JPG/PNG images and WebM/WAV/MP3 audio (maximum 10 MB per file).
            </p>

            {/* Image Upload */}
            <div className="space-y-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4">
              <p className="text-sm font-semibold text-[var(--text-primary)]">Recipe Photo</p>
              {imagePreview ? (
                <div className="space-y-3">
                  <img src={imagePreview} alt="Recipe preview" className="max-h-56 rounded-xl border border-[var(--border-color)] object-contain" />
                  <div className="flex gap-2">
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-4 text-xs font-semibold">
                      <Upload className="h-3.5 w-3.5" /> Replace
                      <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMediaFile(f, 'image', f.name) }} />
                    </label>
                    <button type="button" onClick={() => { setImageKey(null); setImagePreview(null) }} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-red-300 px-4 text-xs font-semibold text-[#B42318]">
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  </div>
                </div>
              ) : (
                <label
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) uploadMediaFile(f, 'image', f.name) }}
                  className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--border-color)] bg-[var(--bg-card)] p-6 text-center cursor-pointer hover:border-[var(--brand-forest)]"
                >
                  <ImagePlus className="h-7 w-7 text-[var(--brand-forest)]" />
                  <span className="mt-2 text-xs font-semibold">Drag &amp; drop a photo here, or click to browse</span>
                  <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMediaFile(f, 'image', f.name) }} />
                </label>
              )}
            </div>

            {/* Voice Recording & Audio Upload */}
            <div className="space-y-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4">
              <p className="text-sm font-semibold text-[var(--text-primary)]">Voice Note (in your own language)</p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={toggleRecording}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-[10px] px-4 text-xs font-semibold text-white ${
                    recording ? 'bg-[#B42318]' : 'bg-[var(--brand-forest-btn)]'
                  }`}
                >
                  {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  <span>{recording ? `Stop Recording (${formatTimer(recordSeconds)})` : 'Record Voice Note'}</span>
                </button>

                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-4 text-xs font-semibold">
                  <Upload className="h-3.5 w-3.5" /> Upload Audio File
                  <input type="file" accept="audio/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMediaFile(f, 'audio', f.name) }} />
                </label>
              </div>
              {uploadingMedia && <p className="text-xs text-[var(--text-secondary)]">Uploading media...</p>}
              {micError && <p role="alert" className="text-xs font-medium text-[#B42318]">{micError}</p>}
              {audioPreview && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <audio controls src={audioPreview} className="flex-1" />
                  <button type="button" onClick={() => { setVoiceKey(null); setAudioPreview(null) }} className="min-h-[44px] rounded-[10px] border border-red-300 px-3 text-xs font-semibold text-[#B42318]">
                    Delete Audio
                  </button>
                </div>
              )}
            </div>

            <div className="flex justify-between pt-2">
              <button type="button" onClick={() => setStep(2)} className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-sm font-medium">
                Previous
              </button>
              <button type="button" onClick={() => setStep(4)} className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white">
                Continue to Review
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Step 4 — Review &amp; Informed Consent</h3>

            <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-app)] p-4 space-y-2 text-sm">
              <p className="text-base font-bold text-[var(--text-primary)]">{title}</p>
              {localNames && <p className="text-xs text-[var(--accent-terracotta)]">Local names: {localNames}</p>}
              <p className="text-xs text-[var(--text-secondary)]">Region: {region || 'Unspecified'} • Language: {language || 'en'}</p>
              <p className="text-sm text-[var(--text-primary)]">{description}</p>
              {ingredients.length > 0 && <p className="text-xs"><strong>Ingredients:</strong> {ingredients.join(', ')}</p>}
              {method && <p className="text-xs"><strong>Method:</strong> {method}</p>}
              {(imageKey || voiceKey) && (
                <p className="text-xs text-[var(--brand-forest)] font-medium">
                  Attachments: {imageKey ? 'Image ' : ''}{voiceKey ? 'Voice Note' : ''}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="c-attr" className="block text-xs font-semibold mb-1.5">Attribution Preference</label>
              <select id="c-attr" value={attribution} onChange={(e) => setAttribution(e.target.value as typeof attribution)} className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-app)] px-3 text-sm">
                <option value="community">Attribute to my Community</option>
                <option value="individual">Attribute to me Individually</option>
                <option value="anonymous">Publish Anonymously</option>
              </select>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-sage)]/40 p-4 cursor-pointer">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-4 w-4 accent-[#245C46]" />
              <span className="text-xs leading-relaxed text-[var(--text-primary)]">
                <strong>Informed Consent (Required):</strong> I confirm I have permission to share this cultural food knowledge and any attached photo or voice note for educational, non-commercial display with the selected attribution. I may withdraw my submission at any time.
              </span>
            </label>

            <div className="flex justify-between pt-2">
              <button type="button" onClick={() => setStep(3)} className="min-h-[44px] rounded-[10px] border border-[var(--border-color)] px-5 text-sm font-medium">
                Previous
              </button>
              <button
                type="button"
                disabled={submitting || !consent}
                onClick={handleSubmit}
                className="min-h-[44px] rounded-[10px] bg-[var(--brand-forest-btn)] px-6 text-sm font-semibold text-white hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Submit for Review'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
