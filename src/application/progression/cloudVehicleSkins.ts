import { parseStudioSkinId, studioSkinId } from '@/domain/progression/vehicleSkinId'
import type { CloudAccountAccess } from './cloudAccountAccess'
import { object, type VehicleSkinCatalogItem } from './cloudProgressWire'

const PAGE_SIZE = 50
const MAX_CURSOR_LENGTH = 8192
const MAX_ID_LENGTH = 80
const MAX_LABEL_LENGTH = 80

function decodeItem(value: unknown) {
  if (!object(value)) throw new Error('Invalid vehicle skin entry.')
  const ref = parseStudioSkinId(value.id)
  if (!ref || ref.id.length > MAX_ID_LENGTH || typeof value.label !== 'string' || !value.label || value.label.trim() !== value.label ||
      value.label.length > MAX_LABEL_LENGTH) throw new Error('Invalid vehicle skin entry.')
  return { key: ref.id, item: { id: studioSkinId(ref.id, ref.revision), label: value.label } }
}

async function decodePage(response: Response) {
  const value: unknown = await response.json()
  if (!object(value) || !Array.isArray(value.items) || value.items.length > PAGE_SIZE) throw new Error('Invalid vehicle skin catalog.')
  const cursor = value.nextCursor
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > MAX_CURSOR_LENGTH))
    throw new Error('Invalid vehicle skin cursor.')
  return { items: value.items.map(decodeItem), cursor }
}

/** Owner preview only. Read newest revisions first, without changing the player's inventory. */
export async function readVehicleSkinCatalog(access: CloudAccountAccess, allowed: () => boolean,
  signal?: AbortSignal): Promise<readonly VehicleSkinCatalogItem[]> {
  const owner = access.owner(), epoch = access.epoch()
  const items = new Map<string, VehicleSkinCatalogItem>()
  const seen = new Set<string>()
  let cursor: string | undefined
  function checkOwner() {
    signal?.throwIfAborted()
    if (!owner || owner !== access.owner() || epoch !== access.epoch()) throw new Error('Account changed.')
    if (!allowed()) throw new Error('Vehicle skin preview requires Cup practice access.')
  }
  checkOwner()
  do {
    const path = cursor ? `vehicle-skins?${new URLSearchParams({ cursor })}` : 'vehicle-skins'
    const page = await access.request(path, { method: 'GET' }, decodePage, signal)
    checkOwner()
    for (const { key, item } of page.items) if (!items.has(key)) items.set(key, item)
    cursor = page.cursor
    if (cursor && seen.has(cursor)) throw new Error('Repeated vehicle skin cursor.')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return [...items.values()]
}
