export type StudioLifecycle = 'archived' | 'trashed'
export type StudioLifecycleFilter = 'active' | 'all' | StudioLifecycle
export type StudioLifecycleAction = 'archive' | 'restore' | 'trash'
const MAX_USAGE_TEXT_LENGTH = 256

export function decodeStudioLifecycle(value: unknown): StudioLifecycle | undefined {
  if (value === undefined || value === 'archived' || value === 'trashed') return value
  throw new Error('Invalid Content Studio lifecycle.')
}

export function nextStudioLifecycle(action: StudioLifecycleAction): StudioLifecycle | undefined {
  if (action === 'restore') return undefined
  return action === 'archive' ? 'archived' : 'trashed'
}

export interface StudioRacerUsage {
  readonly id: string
  readonly revision: string
  readonly label: string
  readonly state: 'draft' | 'published'
  readonly cupWeeks: readonly number[]
}

export interface StudioRigUsage {
  readonly key: string
  readonly sourceSha256: string
  readonly revision: string
  readonly state: 'draft' | 'published'
  readonly publishedRevision?: string
  readonly lifecycle?: StudioLifecycle
}

export interface StudioArtworkUsage {
  readonly racers: readonly StudioRacerUsage[]
  readonly rigs: readonly StudioRigUsage[]
  readonly racerDrafts: number
  readonly racerPublications: number
  readonly rigDrafts: number
  readonly rigPublications: number
  readonly canTrash: boolean
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid artwork usage.')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_USAGE_TEXT_LENGTH) throw new Error('Invalid artwork usage text.')
  return value
}

function revision(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid artwork usage revision.')
  return value
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid artwork usage count.')
  return value
}

function state(value: unknown): 'draft' | 'published' {
  if (value !== 'draft' && value !== 'published') throw new Error('Invalid artwork usage state.')
  return value
}

function racerUsage(raw: unknown): StudioRacerUsage {
  const value = object(raw)
  if (!Array.isArray(value.cupWeeks)) throw new Error('Invalid Cup usage.')
  return {
    id: text(value.id), label: text(value.label), revision: revision(value.revision), state: state(value.state),
    cupWeeks: value.cupWeeks.map(count),
  }
}

function rigUsage(raw: unknown): StudioRigUsage {
  const value = object(raw)
  const lifecycle = decodeStudioLifecycle(value.lifecycle)
  const publishedRevision = value.publishedRevision === undefined ? undefined : revision(value.publishedRevision)
  return {
    key: text(value.key), sourceSha256: revision(value.sourceSha256), revision: revision(value.revision), state: state(value.state),
    ...(publishedRevision ? { publishedRevision } : {}), ...(lifecycle ? { lifecycle } : {}),
  }
}

export function decodeStudioArtworkUsage(raw: unknown): StudioArtworkUsage {
  const value = object(raw)
  if (!Array.isArray(value.racers) || !Array.isArray(value.rigs) || typeof value.canTrash !== 'boolean')
    throw new Error('Invalid artwork usage.')
  return {
    racers: value.racers.map(racerUsage), rigs: value.rigs.map(rigUsage), canTrash: value.canTrash,
    racerDrafts: count(value.racerDrafts), racerPublications: count(value.racerPublications),
    rigDrafts: count(value.rigDrafts), rigPublications: count(value.rigPublications),
  }
}
