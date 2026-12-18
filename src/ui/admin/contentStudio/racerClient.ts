import { decodeStudioContent, decodeStudioRecord, decodeStudioSummary, type StudioContent, type StudioRecord, type StudioSummary } from '@/domain/contentStudio/catalog'
import { decodeRacerDefinition, decodeRacerRecord, type AssetRef, type RacerDefinition, type RacerRecord } from '@/domain/contentStudio/racers'
import { createStudioThumbnail } from './studioLibrary'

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

async function allPages<T>(request: Request, route: string, decode: (raw: unknown) => T, search?: string): Promise<T[]> {
  const seen = new Set<string>()
  const result: T[] = []
  const params = new URLSearchParams()
  if (search) params.set('search', search)
  for (;;) {
    const value = await request(undefined, params.size ? `${route}?${params}` : route)
    if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > 50) throw new Error('Invalid racer list.')
    result.push(...value.items.map(decode))
    const cursor = 'nextCursor' in value ? value.nextCursor : undefined
    if (cursor === undefined) return result
    if (typeof cursor !== 'string' || !cursor || cursor.length > 8192 || seen.has(cursor)) throw new Error('Invalid racer cursor.')
    seen.add(cursor)
    params.set('cursor', cursor)
  }
}

export function createRacerClient(request: Request) {
  return {
    listRacers: (): Promise<readonly RacerRecord[]> => allPages(request, RACERS, decodeRacerRecord),
    async listAssets(kind: 'racer-card' | 'avatar'): Promise<readonly StudioSummary[]> {
      return (await allPages(request, CONTENT, decodeStudioSummary, kind)).filter(item => item.kind === kind)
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
      if (!result || typeof result !== 'object' || !('deleted' in result) || result.deleted !== true) throw new Error('Could not confirm racer deletion.')
    },
    async publishRacer({ id, revision }: AssetRef): Promise<RacerRecord> {
      const record = decodeRacerRecord(recordBody(await request({ action: 'publish', id, revision }, RACERS)))
      if (record.definition.id !== id || record.revision !== revision || record.state !== 'published') throw new Error('Unexpected published racer revision.')
      return record
    },
  }
}

export type RacerClient = ReturnType<typeof createRacerClient>
