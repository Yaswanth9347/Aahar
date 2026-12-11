import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  BookHeart,
  ChevronRight,
  Compass,
  FileHeart,
  FileText,
  LogOut,
  Menu,
  MessageSquareHeart,
  Moon,
  PlusCircle,
  ShieldCheck,
  Sprout,
  Sun,
  X,
} from 'lucide-react'
import type { AuthSession } from '../types'

interface NavItem {
  to: string
  label: string
  group: string
  icon: React.ComponentType<{ className?: string }>
}

export default function AppShell({
  session,
  theme,
  onToggleTheme,
  onLogout,
  children,
}: {
  session: AuthSession
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  onLogout: () => void
  children: React.ReactNode
}) {
  const { pathname } = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)

  const workspaceItems: NavItem[] = [
    { to: '/explore', label: 'Explore Recipes', group: 'Workspace', icon: Compass },
    { to: '/reports', label: 'Health & Ask Aahar', group: 'Workspace', icon: FileHeart },
    { to: '/saved', label: 'My Recipe Collection', group: 'Workspace', icon: BookHeart },
  ]

  const communityItems: NavItem[] = session.roles.includes('contributor')
    ? [
        { to: '/contribute', label: 'Contribute Recipe', group: 'Community', icon: PlusCircle },
        { to: '/submissions', label: 'My Submissions', group: 'Community', icon: FileText },
      ]
    : []

  const adminItems: NavItem[] = session.roles.includes('admin')
    ? [{ to: '/admin', label: 'Admin Moderation', group: 'Moderation', icon: ShieldCheck }]
    : []

  const allItems = [...workspaceItems, ...communityItems, ...adminItems]
  const currentItem = allItems.find((i) => pathname.startsWith(i.to))

  const roleLabel =
    session.primary_role === 'admin'
      ? 'Administrator'
      : session.primary_role === 'tribal_community'
        ? 'Community Contributor'
        : 'General Member'

  const avatarInitial = (session.email?.[0] || 'A').toUpperCase()

  function renderNavGroup(title: string, items: NavItem[]) {
    if (items.length === 0) return null
    return (
      <div className="space-y-1">
        <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          {title}
        </p>
        {items.map((item) => {
          const Icon = item.icon
          const active = pathname === item.to || pathname.startsWith(item.to + '/')
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex min-h-[44px] items-center gap-3 rounded-[12px] px-3 text-sm transition-all duration-150 ${
                active
                  ? 'bg-[var(--bg-sage)] font-semibold text-[var(--brand-forest)] border border-[var(--brand-forest)]/20'
                  : 'font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)]/70'
              }`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          )
        })}
      </div>
    )
  }

  const sidebarContent = (
    <div className="glass-surface flex h-full flex-col justify-between p-4 border-r border-[var(--border-color)]">
      <div className="space-y-6">
        <Link
          to="/explore"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-3 px-2 py-1"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-forest-btn)] text-white shadow-xs">
            <Sprout className="h-5 w-5" />
          </div>
          <div>
            <span className="block text-base font-extrabold tracking-tight text-[var(--text-primary)]">
              Aahar
            </span>
            <span className="block text-[11px] text-[var(--text-secondary)]">
              Roots of Wellness
            </span>
          </div>
        </Link>

        <nav className="space-y-5" aria-label="Main navigation">
          {renderNavGroup('Workspace', workspaceItems)}
          {renderNavGroup('Community', communityItems)}
          {renderNavGroup('Moderation', adminItems)}
        </nav>
      </div>

      {/* Bottom Compact User Profile */}
      <div className="border-t border-[var(--border-color)] pt-4 space-y-2.5">
        <div className="flex items-center gap-3 rounded-xl bg-[var(--bg-muted)]/60 px-3 py-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand-forest-btn)] text-xs font-bold text-white">
            {avatarInitial}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{session.email}</p>
            <p className="text-[11px] font-medium text-[var(--brand-forest)]">{roleLabel}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-red-50 hover:text-[#B42318] hover:border-red-200 dark:hover:bg-red-950/40 dark:hover:text-red-300"
        >
          <LogOut className="h-4 w-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Desktop Sidebar (~240px) */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden bg-black/45 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false)
          }}
        >
          <div className="relative w-64 h-full">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-3 right-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-surface sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[var(--border-color)] px-4 py-2.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[var(--border-color)] text-[var(--text-primary)] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-1.5 text-xs sm:text-sm">
              <span className="font-medium text-[var(--text-secondary)]">{currentItem?.group || 'Aahar'}</span>
              <ChevronRight className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span className="font-semibold text-[var(--text-primary)]">{currentItem?.label || 'Workspace'}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              title="Connected to server"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-muted)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]"
            >
              <span className="h-2 w-2 rounded-full bg-[var(--status-success)]" />
              Online
            </span>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[var(--border-color)] bg-[var(--bg-card)]/70 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-muted)]"
            >
              {theme === 'light' ? <Moon className="h-[18px] w-[18px]" /> : <Sun className="h-[18px] w-[18px]" />}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  )
}
