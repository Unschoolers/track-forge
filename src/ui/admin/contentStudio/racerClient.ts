import { artworkActions } from './artworkClient'
import { decodeRacerPersonalityRecord, type RacerPersonality } from '@/domain/contentStudio/racerPersonality'
import { decodeStudioContent, decodeStudioRecord, decodeStudioSummary, type StudioContent, type StudioKind, type StudioRecord, type StudioSummary } from '@/domain/contentStudio/catalog'
import { decodeRacerDefinition, decodeRacerRecord, type AssetRef, type RacerDefinition, type RacerRecord } from '@/domain/contentStudio/racers'
import { createFramingClient } from '../seasonStudio/cardFraming'
import { createStudioThumbnail } from './studioLibrary'
import { createRacerRigCloudClient } from './racerRigCloudClient'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
const CONTENT = 'content-studio'
const RACERS = 'racers'

export function responseRecord(value: unknown): StudioRecord {
  return decodeStudioRecord(recordBody(value))
}

function recordBody(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('record' in value)) throw new Error('Invalid studio response')
  return value.record
}

export async function saveRecord(request: Request, draft: StudioContent): Promise<StudioRecord> {
  const thumbnail = await createStudioThumbnail(draft)
  const record = responseRecord(await request({ action: 'save', content: draft, ...(thumbnail ? { thumbnail } : {}) }, CONTENT))
  if (JSON.stringify(record.content) !== JSON.stringify(draft)) throw new Error('Saved record content does not match the draft.')
  return record
}

const PAGE_LIMIT = 50
const CURSOR_LIMIT = 8192
function decodePage(value: unknown, seen: ReadonlySet<string>) {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > PAGE_LIMIT) throw new Error('Invalid racer list.')
  const cursor = 'nextCursor' in value ? value.nextCursor : undefined
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > CURSOR_LIMIT || seen.has(cursor))) throw new Error('Invalid racer cursor.')
  const items: unknown[] = value.items
  return { items, cursor }
}

async function allPages<T>(request: Request, route: string, decode: (raw: unknown) => T, kind?: StudioKind, all = false): Promise<T[]> {
  const seen = new Set<string>()
  const result: T[] = []
  const params = new URLSearchParams()
  if (all) params.set('lifecycle', 'all')
  if (kind) params.set('kind', kind)
  for (;;) {
    const value = await request(undefined, params.size ? `${route}?${params}` : route)
    const { items, cursor } = decodePage(value, seen)
    result.push(...items.map(decode))
    if (cursor === undefined) return result
    seen.add(cursor)
    params.set('cursor', cursor)
  }
}

export function confirmDeleted(value: unknown, label: string): void {
  if (!value || typeof value !== 'object' || !('deleted' in value) || value.deleted !== true) throw new Error(`Could not confirm ${label} deletion.`)
}

export function verifyPublished(actual: AssetRef & { readonly state: string }, expected: AssetRef, message: string): void {
  if (actual.id !== expected.id || actual.revision !== expected.revision || actual.state !== 'published') throw new Error(message)
}

export function createRacerClient(request: Request) {
  async function listAssets(kind: 'racer-card' | 'avatar' | 'vehicle-skin' | 'card-background'): Promise<readonly StudioSummary[]> {
    return (await allPages(request, CONTENT, decodeStudioSummary, kind)).filter(item => item.kind === kind)
  }
  return {
    listAssets,
    artwork: artworkActions(request, responseRecord),
    listArtwork: (kind: 'racer-card' | 'avatar') => allPages(request, CONTENT, decodeStudioSummary, kind, true),
    rigs: createRacerRigCloudClient(request),
    async personality(id: string, update?: { personality: RacerPersonality; expectedRevision: number }) {
      const record = decodeRacerPersonalityRecord(await request(update, `racer-personality/${encodeURIComponent(id)}`))
      if (record.id !== id) throw new Error('Unexpected racer identity.')
      if (update && (record.revision !== update.expectedRevision + 1 ||
        record.personality?.voice !== update.personality.voice || record.personality.topic !== update.personality.topic)) {
        throw new Error('Could not confirm personality publication. Reload to check the live version.')
      }
      return record
    },
    framing: createFramingClient(body => request(body, 'season-card-framing?scenes=1'), () => listAssets('card-background')),
    listRacers: (): Promise<readonly RacerRecord[]> => allPages(request, RACERS, decodeRacerRecord),
    async readRacer({ id, revision }: AssetRef): Promise<RacerRecord> {
      const record = decodeRacerRecord(recordBody(await request({ action: 'read', id, revision }, RACERS)))
      if (record.definition.id !== id || record.revision !== revision) throw new Error('Unexpected racer revision.')
      return record
    },
    async readAsset({ id, revision }: AssetRef): Promise<StudioRecord> {
      const record = responseRecord(await request({ action: 'read', id, revision }, CONTENT))
      if (record.content.id !== id || record.revision !== revision) throw new Error('Unexpected artwork revision.')
      return record
    },
    saveAsset: (content: StudioContent) => saveRecord(request, decodeStudioContent(content)),
    async saveRacer(input: RacerDefinition): Promise<RacerRecord> {
      const definition = decodeRacerDefinition(input)
      const record = decodeRacerRecord(recordBody(await request({ action: 'save', definition }, RACERS)))
      if (JSON.stringify(record.definition) !== JSON.stringify(definition)) throw new Error('Saved racer does not match the draft.')
      return record
    },
    async deleteRacer({ id, revision }: AssetRef): Promise<void> {
      const result = await request({ action: 'delete', id, revision }, RACERS)
      confirmDeleted(result, 'racer')
    },
    async publishRacer({ id, revision }: AssetRef): Promise<RacerRecord> {
      const record = decodeRacerRecord(recordBody(await request({ action: 'publish', id, revision }, RACERS)))
      verifyPublished({ id: record.definition.id, revision: record.revision, state: record.state }, { id, revision }, 'Unexpected published racer revision.')
      return record
    },
  }
}

export type RacerClient = ReturnType<typeof createRacerClient>

