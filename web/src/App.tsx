import { useCallback, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { apiFetch } from './lib/api'
import AppShell from './components/AppShell'
import LoginPage from './pages/LoginPage'
import ExploreRecipesPage from './pages/ExploreRecipesPage'
import HealthAndAskPage from './pages/HealthAndAskPage'
import SavedRecipesPage from './pages/SavedRecipesPage'
import ContributeRecipePage from './pages/ContributeRecipePage'
import MySubmissionsPage from './pages/MySubmissionsPage'
import AdminModulePage from './pages/AdminModulePage'
import type { AuthSession, RecipeItem } from './types'

const SESSION_KEY = 'ahara_session_v2'
const THEME_KEY = 'aahar_theme_v2'

export default function App() {
  const navigate = useNavigate()
  const [session, setSession] = useState<AuthSession | null>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY)
      return raw ? (JSON.parse(raw) as AuthSession) : null
    } catch {
      return null
    }
  })

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem(THEME_KEY)
    return saved === 'dark' ? 'dark' : 'light'
  })

  const [recipes, setRecipes] = useState<RecipeItem[]>([])
  const [savedRecipes, setSavedRecipes] = useState<RecipeItem[]>([])
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set())
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>({})
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState<string | null>(null)

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') root.classList.add('dark')
    else root.classList.remove('dark')
    localStorage.setItem(THEME_KEY, theme)
  }, [theme])

  const loadCatalogAndSaved = useCallback(async () => {
    if (!session) return
    setCatalogError(null)
    try {
      const [cat, sv] = await Promise.all([
        apiFetch<{ items: RecipeItem[] }>('/foods?limit=100'),
        apiFetch<{ items: RecipeItem[] }>('/saved-recipes', { token: session.access_token }),
      ])
      setRecipes(cat.items)
      setSavedRecipes(sv.items)
      setLikeCounts((prev) => {
        const next = { ...prev }
        cat.items.forEach((r) => {
          next[r.id] = r.like_count ?? 0
        })
        return next
      })
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to load recipes.')
    } finally {
      setCatalogLoading(false)
    }
  }, [session])

  useEffect(() => {
    if (!session) return
    loadCatalogAndSaved()
    const timer = setInterval(loadCatalogAndSaved, 15000)
    const onFocus = () => loadCatalogAndSaved()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [session, loadCatalogAndSaved])

  async function handleToggleLike(id: string) {
    if (!session) return
    const res = await apiFetch<{ liked: boolean; like_count: number }>(`/foods/${id}/like`, {
      method: 'POST',
      token: session.access_token,
    })
    setLikedIds((prev) => {
      const next = new Set(prev)
      if (res.liked) next.add(id)
      else next.delete(id)
      return next
    })
    setLikeCounts((prev) => ({ ...prev, [id]: res.like_count }))
  }

  async function handleToggleSave(id: string) {
    if (!session) return
    await apiFetch(`/foods/${id}/save`, {
      method: 'POST',
      token: session.access_token,
    })
    loadCatalogAndSaved()
  }

  function handleAuth(next: AuthSession) {
    setSession(next)
    localStorage.setItem(SESSION_KEY, JSON.stringify(next))
    if (next.primary_role === 'admin') navigate('/admin')
    else if (next.primary_role === 'tribal_community') navigate('/contribute')
    else navigate('/explore')
  }

  function handleLogout() {
    setSession(null)
    localStorage.removeItem(SESSION_KEY)
    navigate('/login')
  }

  const landing = !session
    ? '/login'
    : session.primary_role === 'admin'
      ? '/admin'
      : session.primary_role === 'tribal_community'
        ? '/contribute'
        : '/explore'

  const savedIds = new Set(savedRecipes.map((s) => s.id))

  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage onAuth={handleAuth} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  return (
    <AppShell
      session={session}
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      onLogout={handleLogout}
    >
      <Routes>
        <Route
          path="/explore"
          element={
            <ExploreRecipesPage
              recipes={recipes}
              savedIds={savedIds}
              likedIds={likedIds}
              likeCounts={likeCounts}
              loading={catalogLoading}
              error={catalogError}
              onRetry={loadCatalogAndSaved}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
            />
          }
        />
        <Route
          path="/ask"
          element={
            <HealthAndAskPage
              token={session.access_token}
              defaultTab="ask"
              savedIds={savedIds}
              likedIds={likedIds}
              likeCounts={likeCounts}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
            />
          }
        />
        <Route
          path="/reports"
          element={
            <HealthAndAskPage
              token={session.access_token}
              defaultTab="reports"
              savedIds={savedIds}
              likedIds={likedIds}
              likeCounts={likeCounts}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
            />
          }
        />
        <Route
          path="/saved"
          element={
            <SavedRecipesPage
              savedRecipes={savedRecipes}
              likedIds={likedIds}
              likeCounts={likeCounts}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
            />
          }
        />
        <Route
          path="/contribute"
          element={
            session.roles.includes('contributor') ? (
              <ContributeRecipePage token={session.access_token} onSubmitted={loadCatalogAndSaved} />
            ) : (
              <Navigate to={landing} replace />
            )
          }
        />
        <Route
          path="/submissions"
          element={
            session.roles.includes('contributor') ? (
              <MySubmissionsPage token={session.access_token} />
            ) : (
              <Navigate to={landing} replace />
            )
          }
        />
        <Route
          path="/admin"
          element={
            session.roles.includes('admin') ? (
              <AdminModulePage token={session.access_token} onCatalogChanged={loadCatalogAndSaved} />
            ) : (
              <Navigate to={landing} replace />
            )
          }
        />
        <Route path="/public" element={<Navigate to="/explore" replace />} />
        <Route path="/tribal" element={<Navigate to="/contribute" replace />} />
        <Route path="/login" element={<Navigate to={landing} replace />} />
        <Route path="*" element={<Navigate to={landing} replace />} />
      </Routes>
    </AppShell>
  )
}
