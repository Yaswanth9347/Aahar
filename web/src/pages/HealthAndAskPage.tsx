import { useState } from 'react'
import { FileHeart, MessageSquareHeart } from 'lucide-react'
import AskAAharPage from './AskAAharPage'
import HealthReportsPage from './HealthReportsPage'

export default function HealthAndAskPage({
  token,
  defaultTab = 'reports',
  savedIds,
  likedIds,
  likeCounts,
  onToggleLike,
  onToggleSave,
}: {
  token: string
  defaultTab?: 'reports' | 'ask'
  savedIds: Set<string>
  likedIds: Set<string>
  likeCounts: Record<string, number>
  onToggleLike: (id: string) => void
  onToggleSave: (id: string) => void
}) {
  const [activeTab, setActiveTab] = useState<'reports' | 'ask'>(defaultTab)

  return (
    <div className="space-y-6">
      {/* Unified Mode Switcher */}
      <div
        role="tablist"
        aria-label="Health Reports and Ask Aahar"
        className="glass-surface inline-flex rounded-[14px] p-1.5 gap-1.5"
      >
        <button
          role="tab"
          type="button"
          aria-selected={activeTab === 'reports'}
          onClick={() => setActiveTab('reports')}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-[10px] px-4 text-sm font-semibold transition-all duration-150 ${
            activeTab === 'reports'
              ? 'bg-[var(--brand-forest-btn)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <FileHeart className="h-4 w-4" />
          <span>Health Report Interpreter</span>
        </button>

        <button
          role="tab"
          type="button"
          aria-selected={activeTab === 'ask'}
          onClick={() => setActiveTab('ask')}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-[10px] px-4 text-sm font-semibold transition-all duration-150 ${
            activeTab === 'ask'
              ? 'bg-[var(--brand-forest-btn)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MessageSquareHeart className="h-4 w-4" />
          <span>Ask Aahar</span>
        </button>
      </div>

      {activeTab === 'reports' ? (
        <HealthReportsPage token={token} />
      ) : (
        <AskAAharPage
          token={token}
          savedIds={savedIds}
          likedIds={likedIds}
          likeCounts={likeCounts}
          onToggleLike={onToggleLike}
          onToggleSave={onToggleSave}
        />
      )}
    </div>
  )
}
