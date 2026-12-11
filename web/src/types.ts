export interface AuthSession {
  user_id: string
  email: string
  access_token: string
  primary_role: 'general_public' | 'tribal_community' | 'admin'
  roles: string[]
}

export interface RecipeItem {
  id: string
  title: string
  local_names: string[]
  region: string | null
  community?: string | null
  season?: string | null
  food_group?: string | null
  language: string
  kind: string
  summary: string
  ingredients: string[]
  method: string | null
  preparation_context?: string | null
  media_attachments?: { image?: string; audio?: string }
  attribution: string
  source_citation: string
  source_license?: string
  is_synthetic_demo?: boolean
  like_count?: number
}

export interface MyContribution {
  id: string
  title: string
  kind: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED' | 'WITHDRAWN'
  reviewer_notes: string | null
  published_entry_id: string | null
  created_at: string
  media_object_key?: string | null
}

export interface PendingContribution {
  id: string
  title: string
  local_names: string[]
  language: string
  region: string | null
  community: string | null
  kind: string
  description: string
  ingredients: string[]
  method: string | null
  attribution_choice: string
  knowledge_holder_name: string | null
  media_object_key: string | null
  voice_object_key: string | null
  created_at: string
}

export interface AuditEvent {
  id: string
  actor_id: string | null
  action: string
  resource_type: string
  resource_id: string | null
  outcome: string
  metadata: Record<string, unknown>
  created_at: string
}

export interface MarkerRow {
  marker_name: string
  raw_value: string
  comparator: string
  numeric_value: number | null
  unit: string
  is_extracted?: boolean
}
