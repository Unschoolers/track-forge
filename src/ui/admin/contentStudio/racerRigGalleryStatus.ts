import { listLayeredRigDraftKeys } from '@/infrastructure/storage/layeredRigDraftStore'
import { rigArtworkSha256 } from './racerLayeredRigAssets'
import type { RacerRigCloudMetadata, RacerRigStatusClient } from './racerRigCloudClient'
import type { RigArtworkOption } from './racerRigSources'

export type RigGalleryStatus =
  | 'archived' | 'trashed' | 'checking' | 'unknown' | 'none' | 'local' | 'database' | 'published'
  | 'published-local' | 'published-database' | 'local-unknown'

export const RIG_GALLERY_LABELS: Readonly<Record<RigGalleryStatus, string>> = {
  archived: 'Rig archived',
  trashed: 'Rig in trash',
  checking: 'Checking rig…',
  unknown: 'Status unavailable',
  none: 'No layered rig',
  local: 'Local draft',
  database: 'Database draft',
  published: 'Published',
  'published-local': 'Published + local draft',
  'published-database': 'Published + database draft',
  'local-unknown': 'Local draft · publish unknown',
}

type CloudLookup = RacerRigCloudMetadata | undefined | 'unknown'

export async function exactRecord(option: RigArtworkOption, records: readonly RacerRigCloudMetadata[]): Promise<CloudLookup> {
  if (!records.length) return undefined
  // An uploaded asset key includes its immutable content revision.
  if (option.key.startsWith('upload:')) return records.length === 1 ? records[0] : 'unknown'
  try {
    const sha = await rigArtworkSha256(await option.load())
    return records.find(record => record.sourceSha256 === sha)
  } catch {
    // An unverified bundled source must never appear published.
    return 'unknown'
  }
}

export function rigGalleryStatus(record: CloudLookup, local: boolean | undefined): RigGalleryStatus {
  if (record === 'unknown') return local ? 'local-unknown' : 'unknown'
  if (record?.lifecycle) return record.lifecycle
  if (record?.publishedRevision) {
    if (local) return 'published-local'
    return record.state === 'draft' ? 'published-database' : 'published'
  }
  if (local) return 'local'
  if (record) return 'database'
  return local === undefined ? 'unknown' : 'none'
}

/** Status reads only metadata and IndexedDB keys, never complete rig archives. */
export async function rigInventory(client: RacerRigStatusClient, keys: readonly string[]) {
  const [cloud, device] = await Promise.allSettled([
    client.status(keys), listLayeredRigDraftKeys(),
  ])
  const drafts = device.status === 'fulfilled' ? new Set(device.value) : undefined
  const byKey = new Map<string, RacerRigCloudMetadata[]>()
  if (cloud.status === 'fulfilled') {
    for (const record of cloud.value) {
      const matches = byKey.get(record.key) ?? []
      matches.push(record)
      byKey.set(record.key, matches)
    }
  }
  return { drafts, byKey, unavailable: cloud.status === 'rejected' }
}

export async function loadRigGalleryStatuses(
  client: RacerRigStatusClient, options: readonly RigArtworkOption[],
): Promise<ReadonlyMap<string, RigGalleryStatus>> {
  const { drafts, byKey, unavailable } = await rigInventory(client, options.map(option => option.key))
  const statuses = await Promise.all(options.map(async option => {
    const record = !unavailable ? await exactRecord(option, byKey.get(option.key) ?? []) : 'unknown'
    return [option.key, rigGalleryStatus(record, drafts?.has(option.key))] as const
  }))
  return new Map(statuses)
}
