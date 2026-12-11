import Dexie, { type Table } from 'dexie'

export interface CachedFoodEntry {
  id: string
  slug: string
  title: string
  local_names: string[]
  language: string
  region: string | null
  community: string | null
  season: string | null
  food_group: string | null
  food_form: string | null
  kind: 'food_composition' | 'recipe' | 'cultural_practice'
  summary: string
  preparation_context: string | null
  attribution: string
  review_status: string
  is_synthetic_demo: boolean
  version: number
  saved_offline?: boolean
}

export interface SavedAnswer {
  answer_id: string
  scope_key: string
  question: string
  language: 'en' | 'hi'
  answer: string
  citations: Array<{
    entry_id: string
    source_id: string
    entry_version: number
    title: string
    source_citation: string
  }>
  created_at: string
}

export interface QueuedQuestion {
  id?: number
  scope_key: string
  request_id: string
  question: string
  language: 'en' | 'hi'
  status: 'queued' | 'syncing' | 'failed'
  attempts: number
  created_at: string
}

export interface SyncMeta {
  key: string
  snapshot_version: number
  last_synced_at: string
  real_count: number
  demo_count: number
}

class AharaOfflineDB extends Dexie {
  foods!: Table<CachedFoodEntry, string>
  savedAnswers!: Table<SavedAnswer, string>
  questionQueue!: Table<QueuedQuestion, number>
  syncMeta!: Table<SyncMeta, string>

  constructor() {
    super('ahara_offline_v1')
    this.version(1).stores({
      foods: 'id, slug, kind, region, season, food_group, version',
      savedAnswers: 'answer_id, scope_key, created_at',
      questionQueue: '++id, scope_key, request_id, status',
      syncMeta: 'key',
    })
  }
}

export const offlineDb = new AharaOfflineDB()

export async function clearAccountScopedCaches(scopeKey: string): Promise<void> {
  await offlineDb.savedAnswers.where('scope_key').equals(scopeKey).delete()
  await offlineDb.questionQueue.where('scope_key').equals(scopeKey).delete()
}

export async function applySnapshotAndInvalidate(snapshot: {
  snapshot_version: number
  full_refresh_required: boolean
  entries: CachedFoodEntry[]
  tombstones: Array<{ entry_id: string; version: number; reason: string }>
  counts: { real_sourced: number; synthetic_demo: number }
}): Promise<void> {
  await offlineDb.transaction('rw', offlineDb.foods, offlineDb.savedAnswers, offlineDb.syncMeta, async () => {
    if (snapshot.full_refresh_required) {
      await offlineDb.foods.clear()
    }
    if (snapshot.entries.length > 0) {
      await offlineDb.foods.bulkPut(snapshot.entries)
    }

    const removedIds = new Set(snapshot.tombstones.map((t) => t.entry_id))
    for (const eid of removedIds) {
      await offlineDb.foods.delete(eid)
    }

    // Invalidate saved answers that cite withdrawn/removed entry IDs
    if (removedIds.size > 0) {
      const allSaved = await offlineDb.savedAnswers.toArray()
      const toDelete = allSaved
        .filter((sa) => sa.citations.some((c) => removedIds.has(c.entry_id)))
        .map((sa) => sa.answer_id)
      if (toDelete.length > 0) {
        await offlineDb.savedAnswers.bulkDelete(toDelete)
      }
    }

    await offlineDb.syncMeta.put({
      key: 'catalog',
      snapshot_version: snapshot.snapshot_version,
      last_synced_at: new Date().toISOString(),
      real_count: snapshot.counts.real_sourced,
      demo_count: snapshot.counts.synthetic_demo,
    })
  })
}
