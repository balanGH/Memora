export type MediaKind = 'image' | 'video'

export interface MediaItem {
  id: number
  filename: string
  kind: MediaKind
  width: number | null
  height: number | null
  taken_at: string | null
  thumb_path: string | null
  is_favorite: boolean
  is_archived?: boolean
  is_hidden?: boolean
  gps_lat?: number | null
  gps_lon?: number | null
  score?: number
}

export interface MediaDetail extends MediaItem {
  path: string
  size_bytes: number | null
  camera_make: string | null
  camera_model: string | null
  taken_at: string | null
  tags: { id: number; kind: string; label: string; confidence: number }[]
  people: { id: number; name: string | null }[]
}

export interface MediaPage {
  total: number
  offset: number
  limit: number
  items: MediaItem[]
}

export interface Person {
  id: number
  name: string | null
  cover_media_id: number | null
  cover_thumb: string | null
  is_hidden: boolean
  photo_count: number
  gender?: 'male' | 'female' | null
  birth_year?: number | null
}

export interface Album {
  id: number
  name: string
  is_smart: number
  cover_media_id: number | null
  cover_thumb: string | null
  count: number
  created_at: string
}

export interface LibraryStats {
  total: number
  favorites: number
  archived: number
  hidden: number
  trashed: number
  people: number
}

export interface ScanState {
  scan: {
    running: boolean
    total: number
    processed: number
    added: number
    updated?: number
    moved?: number
    missing?: number
    failed?: number
    cancelled?: boolean
    current_folder: string | null
  }
  ai: AiStatus
}

export interface GpuInfo {
  name: string
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other'
  memory_mb: number | null
  driver: string | null
}

/** Hardware + AI backend status from GET /api/system. */
export interface SystemInfo {
  device: 'cuda' | 'directml' | 'coreml' | 'cpu'
  is_gpu: boolean
  providers: string[]
  gpus: GpuInfo[]
  onnxruntime: string | null
  recommended_package: string | null
  reason: string
  insightface_installed: boolean
  active_backend: 'stub' | 'insightface' | null
  active_providers: string[]
  gpu_in_use: boolean
  /** model id per AI service, null = not installed / disabled */
  models?: AiModels | null
  ai_init_errors?: string[]
}

export interface AiModels {
  faces: string | null
  tags: string | null
  ocr: string | null
  embed: string | null
}

export interface Place {
  key: string
  lat: number
  lon: number
  count: number
  cover_id: number
  latest: string | null
}

export interface RelationNode {
  id: number
  name: string | null
  cover_media_id: number | null
  photo_count?: number
  is_hidden?: number
  gender?: 'male' | 'female' | null
  birth_year?: number | null
}
/** Hints from the face model's per-photo guesses (never saved by themselves). */
export interface PersonEstimates {
  faces: number
  gender: { male: number; female: number; suggestion: 'male' | 'female' | null; share: number }
  birth_year: { estimate: number; plus_minus: number; photos: number } | null
}
export type RelationKind =
  | 'parent'
  | 'child'
  | 'spouse'
  | 'sibling'
  | 'friend'
  | 'relative'
  | 'colleague'
  | 'custom'
export interface RelationEdge {
  id: number
  person_a: number
  person_b: number
  label: string
  directed: number
  kind?: RelationKind
  created_at?: string
  updated_at?: string | null
}
export interface RelationInput {
  person_a: number
  person_b: number
  kind: RelationKind
  label?: string
  directed?: boolean
  replace?: boolean
}
export interface RelationGraph {
  nodes: RelationNode[]
  edges: RelationEdge[]
}
export interface RelationSuggestion {
  a: number
  b: number
  shared: number
  a_name: string | null
  b_name: string | null
}
export interface FamilySuggestion {
  parent: number
  child: number
  parent_age: number
  child_age: number
  gap: number
  shared: number
  parent_gender: string | null
  parent_name: string | null
  child_name: string | null
}

export type LibraryView = 'photos' | 'favorites' | 'archive' | 'hidden' | 'trash'
export type SortKey = 'newest' | 'oldest' | 'favorites' | 'added'

export interface Folder {
  id: number
  path: string
  added_at: string
  last_scan: string | null
  watch?: number
}

export interface AiStatus {
  running: boolean
  processed: number
  total: number
  failed: number
  paused: boolean
  cancelling: boolean
  current: string | null
  finished_at: string | null
}

export interface ProcessingStages {
  total: number
  images: number
  videos: number
  thumbnails: number
  hashed: number
  faces_media: number
  faces_total: number
  ocr: number
  embeddings: number
  ai_processed: number
  failed: number
  duplicates: number
  missing?: number
  scan_failures?: number
  ai_pending?: number
  stub_results?: { tags: number; faces: number }
  models?: AiModels
}

export interface MissingMedia {
  id: number
  filename: string
  path: string
  missing_since: string | null
}

export interface ScanFailure {
  path: string
  error: string
  attempts: number
  last_attempt: string
}

export interface ProcessingSnapshot {
  scan: ScanState['scan']
  ai: AiStatus
  watch: { running: boolean; watched: number; added_total: number; last_check: string | null }
  stages: ProcessingStages
}

export interface FailedMedia {
  id: number
  filename: string
  ai_error: string
}

export interface PrivacyInfo {
  local_ai: boolean
  ai_backend: string
  uploads_enabled: boolean
  network: {
    tile_requests: number
    tiles_cached: number
    tiles_bytes: number
    description: string
  }
  storage: { name: string; path: string; bytes: number }[]
}

export interface DuplicateItem extends MediaItem {
  path: string
  size_bytes: number | null
}

export interface DuplicateGroup {
  hash: string
  items: DuplicateItem[]
}

export interface TimelineMonth {
  month: string | null
  count: number
  offset: number
}

export interface SearchSuggestions {
  people: { id: number; name: string; count: number }[]
  tags: { label: string; count: number }[]
}

export type MediaFlag = 'is_favorite' | 'is_archived' | 'is_hidden' | 'is_trashed'
