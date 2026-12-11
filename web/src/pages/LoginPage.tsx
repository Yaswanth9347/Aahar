import { useState } from 'react'
import {
  BookOpenCheck,
  CheckCircle2,
  Eye,
  EyeOff,
  HeartPulse,
  Lock,
  Mail,
  ShieldCheck,
  Sprout,
  User,
} from 'lucide-react'
import { apiFetch } from '../lib/api'
import loginHeroImg from '../assets/login-hero.webp'
import type { AuthSession } from '../types'

export default function LoginPage({
  onAuth,
}: {
  onAuth: (session: AuthSession) => void
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [userType, setUserType] = useState<'general_public' | 'tribal_community'>('general_public')
  const [region, setRegion] = useState('')
  const [communityName, setCommunityName] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setMessage(null)
    setLoading(true)
    try {
      if (mode === 'login') {
        const res = await apiFetch<AuthSession>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        })
        onAuth(res)
      } else {
        const res = await apiFetch<AuthSession>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            display_name: displayName || undefined,
            user_type: userType,
            region: region || undefined,
            community_name: communityName || undefined,
          }),
        })
        if (res.access_token) {
          onAuth(res)
        } else {
          setMode('login')
          setMessage('Account created. Please sign in with your email and password.')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please check your credentials.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-app)] lg:flex-row">
      {/* Left Branding Panel (~45%) */}
      <div
        className="relative flex flex-col justify-between overflow-hidden p-8 text-white sm:p-12 lg:w-[45%]"
        style={{
          backgroundImage: `url(${loginHeroImg})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }}
      >
        {/* Subtle dark emerald gradient overlay preserving center visual clarity */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#10291F]/80 via-[#153528]/45 to-[#10291F]/88"
        />

        <div className="relative space-y-6">
          <div className="inline-flex items-center gap-2.5 rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-semibold tracking-wide backdrop-blur-xs">
            <Sprout className="h-4 w-4 text-[#D5A443]" />
            <span>Aahar • Roots of Wellness</span>
          </div>

          <div className="space-y-3">
            <h1 className="text-3xl font-extrabold leading-tight sm:text-4xl">
              Rooted in tradition. Powered by AI.
            </h1>
            <p className="max-w-md text-sm leading-relaxed text-white/85">
              A calm, trustworthy space to explore indigenous Indian food knowledge, preserve community recipes, and understand laboratory health reports in plain language.
            </p>
          </div>
        </div>

        <div className="relative mt-10 space-y-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-white/10 p-2">
              <BookOpenCheck className="h-4 w-4 text-[#D5A443]" />
            </div>
            <div>
              <p className="text-sm font-semibold">Explore cultural food knowledge</p>
              <p className="text-xs text-white/75">Search regional recipes with verified sources and attribution.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-white/10 p-2">
              <Sprout className="h-4 w-4 text-[#D5A443]" />
            </div>
            <div>
              <p className="text-sm font-semibold">Preserve community traditions</p>
              <p className="text-xs text-white/75">Share recipes and voice notes with informed consent.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-white/10 p-2">
              <HeartPulse className="h-4 w-4 text-[#D5A443]" />
            </div>
            <div>
              <p className="text-sm font-semibold">Understand health reports</p>
              <p className="text-xs text-white/75">Plain-language educational insights with clinical safety guardrails.</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Area (~55%) */}
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-8 lg:w-[55%]">
        <div className="glass-surface w-full max-w-[440px] rounded-[20px] p-6 sm:p-8 space-y-6">
          <div>
            <h2 className="text-2xl font-bold text-[var(--text-primary)]">
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {mode === 'login'
                ? 'Sign in to continue to your wellness workspace.'
                : 'Choose your role to get started with Aahar.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-muted)] p-1">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(null) }}
              className={`min-h-[44px] rounded-[10px] text-sm font-semibold transition-all duration-150 ${
                mode === 'login'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(null) }}
              className={`min-h-[44px] rounded-[10px] text-sm font-semibold transition-all duration-150 ${
                mode === 'register'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-[var(--text-primary)]">
                    Select Account Role
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setUserType('general_public')}
                      className={`relative flex flex-col items-start rounded-xl border p-3.5 text-left transition-all duration-150 ${
                        userType === 'general_public'
                          ? 'border-[var(--brand-forest)] bg-[var(--bg-sage)]/70'
                          : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-muted)]/50'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <User className="h-4 w-4 text-[var(--brand-forest)]" />
                        {userType === 'general_public' && (
                          <CheckCircle2 className="h-4 w-4 text-[var(--brand-forest)]" />
                        )}
                      </div>
                      <span className="mt-2 text-xs font-bold text-[var(--text-primary)]">General User</span>
                      <span className="mt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]">
                        Explore recipes &amp; understand reports
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setUserType('tribal_community')}
                      className={`relative flex flex-col items-start rounded-xl border p-3.5 text-left transition-all duration-150 ${
                        userType === 'tribal_community'
                          ? 'border-[var(--brand-forest)] bg-[var(--bg-sage)]/70'
                          : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-muted)]/50'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <Sprout className="h-4 w-4 text-[var(--brand-forest)]" />
                        {userType === 'tribal_community' && (
                          <CheckCircle2 className="h-4 w-4 text-[var(--brand-forest)]" />
                        )}
                      </div>
                      <span className="mt-2 text-xs font-bold text-[var(--text-primary)]">Community Contributor</span>
                      <span className="mt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]">
                        Share recipes &amp; voice notes
                      </span>
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="display-name" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-3.5 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
                  />
                </div>

                {userType === 'tribal_community' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="community" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                        Community
                      </label>
                      <input
                        id="community"
                        value={communityName}
                        onChange={(e) => setCommunityName(e.target.value)}
                        placeholder="e.g. Munda"
                        className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="region" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                        Region
                      </label>
                      <input
                        id="region"
                        value={region}
                        onChange={(e) => setRegion(e.target.value)}
                        placeholder="e.g. Jharkhand"
                        className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] pl-10 pr-3.5 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-secondary)]" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)] pl-10 pr-11 text-sm text-[var(--text-primary)] focus:border-[var(--brand-forest)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[46px] w-full rounded-[10px] bg-[var(--brand-forest-btn)] text-sm font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-forest-hover)] disabled:opacity-50"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          {error && (
            <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-medium text-[#B42318] dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}
          {message && (
            <div className="rounded-xl border border-emerald-300 bg-[var(--bg-sage)] p-3 text-xs font-medium text-[var(--brand-forest)]">
              {message}
            </div>
          )}

          <div className="flex items-start gap-2 border-t border-[var(--border-color)] pt-4 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand-forest)] mt-0.5" />
            <span>
              Aahar provides cultural food heritage and educational health information only. It does not diagnose, prescribe, or replace professional medical care.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
