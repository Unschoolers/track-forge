import type { CloudProgressPort, PersonalSyncDiagnostics, PersonalSyncItem, PersonalSyncKind, PersonalSyncRetirement } from './cloudProgressWire'

interface MetadataOptions {
  readonly listPersonal: NonNullable<CloudProgressPort['listPersonal']>
  readonly check: () => void
  readonly diagnostics: PersonalSyncDiagnostics
  readonly signal?: AbortSignal | undefined
}

function rememberLatest(latest: Map<string, PersonalSyncItem>, item: PersonalSyncItem): void {
  const previous = latest.get(item.key)
  if (!previous || item.createdAt > previous.createdAt || (item.createdAt === previous.createdAt && item.id > previous.id)) {
    latest.set(item.key, item)
  }
}

function pinnedTracks(retirements: readonly PersonalSyncRetirement[]): Set<string> {
  const pinned = new Set<string>(retirements.map(row => row.retirement.canonicalId))
  for (const row of retirements) pinned.delete(row.key)
  return pinned
}

function excludeDrift(latest: Map<string, PersonalSyncItem>): void {
  for (const [key, item] of latest) if (item.drift) latest.delete(key)
}

/** Read the authoritative version per key without retaining obsolete metadata.
 * Account and cancellation fences run on both sides of every page request. */
export async function collectPersonalSyncMetadata(kind: PersonalSyncKind, options: MetadataOptions) {
  const { listPersonal, check, diagnostics, signal } = options
  const latest = new Map<string, PersonalSyncItem>()
  const retirements: PersonalSyncRetirement[] = []
  const cursors = new Set<string>()
  let driftTrackSync = kind === 'track'
  let cursor: string | undefined
  do {
    check()
    const page = await listPersonal(kind, cursor, signal)
    diagnostics.kinds[kind].metadataPages++
    check()
    driftTrackSync &&= page.driftTrackSync === 1
    for (const item of page.items) rememberLatest(latest, item)
    if (kind === 'track') for (const row of page.retirements ?? []) retirements.push(row)
    cursor = page.cursor
    if (cursor && cursors.has(cursor)) throw new Error('Repeated cloud sync cursor.')
    if (cursor) cursors.add(cursor)
  } while (cursor)
  if (!driftTrackSync) excludeDrift(latest)
  const pinned = pinnedTracks(retirements)
  if (kind === 'track') {
    diagnostics.retirementRows = retirements.length
    diagnostics.pinnedTracks = pinned.size
  }
  diagnostics.kinds[kind].listed = latest.size
  return { latest, retirements, pinned, driftTrackSync }
}
