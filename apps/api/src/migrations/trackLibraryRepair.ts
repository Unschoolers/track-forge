import type { DatabaseMigration, MigrationPlan } from './migrationContract.js'
import { getConfig } from '../config.js'
import { cosmosContainer } from '../cloudCosmos.js'
import { createSyncStore } from '../personalSyncStore.js'
import { verifyPrivateTrackRetirement, resolvePrivateRetirements, type InboxRetirementProof } from '../publicationValidation.js'
import { verifiedContent } from '../inboxRetirementArchive.js'
import { discoverNextMigrationAccount, requireActiveAccount } from './migrationAccounts.js'
import { scanTrackLibrary, type InspectedCloudTrack } from './trackLibraryScan.js'
import { summarizeTrackLibrary } from './trackLibraryAudit.js'
import { commitTrackRetirement, type TrackRetirement } from './trackRetirementWriter.js'
import { planRecordCopies, commitRecordCopy, type RecordCopy } from './trackRecordRepair.js'
import { HttpError } from '../http.js'

interface RepairPayload { readonly retirements: readonly TrackRetirement[]; readonly records: readonly RecordCopy[] }

function preferredImport(group: readonly InspectedCloudTrack[], pinned: ReadonlySet<string>) {
  return [...group].sort((a, b) => Number(!!b.shortCode) - Number(!!a.shortCode) ||
    Number(!b.numbered && b.inbox === 'none') - Number(!a.numbered && a.inbox === 'none') ||
    Number(pinned.has(b.row.key)) - Number(pinned.has(a.row.key)) ||
    a.row.createdAt - b.row.createdAt || a.row.key.localeCompare(b.row.key))[0]!
}

/** Preserve authored IDs and marketplace association; never use name alone. */
export function chooseTrackRetirements(rows: readonly InspectedCloudTrack[], pinned: ReadonlySet<string>) {
  const groups = new Map<string, InspectedCloudTrack[]>()
  for (const row of rows) {
    if (!row.imported || !row.signedFingerprint || row.foreignInbox) continue
    const group = groups.get(row.signedFingerprint) ?? []
    group.push(row)
    groups.set(row.signedFingerprint, group)
  }
  const pairs: { source: InspectedCloudTrack; target: InspectedCloudTrack }[] = []
  let blockedCopies = 0
  for (const group of groups.values()) {
    const first = group[0]!
    const codes = new Set(group.flatMap(row => row.shortCode ? [row.shortCode] : []))
    const owned = rows.find(row => !row.imported && !!row.creatorId && row.row.key === first.authoredId &&
      row.creatorId === first.creatorId && row.layoutHash === first.layoutHash &&
      [...codes].every(code => code === row.shortCode))
    const target = owned ?? preferredImport(group, pinned)
    for (const source of group) {
      if (source.row.key === target.row.key) continue
      if (source.shortCode && source.shortCode !== target.shortCode) { blockedCopies++; continue }
      pairs.push({ source, target })
    }
  }
  return { pairs: pairs.sort((a, b) => a.source.row.key.localeCompare(b.source.row.key)), blockedCopies }
}

async function planRetirements(rows: readonly InspectedCloudTrack[], aliases: Record<string, InboxRetirementProof>, owner: string, maximum: number) {
  const { pairs, blockedCopies } = chooseTrackRetirements(rows, new Set(Object.values(aliases).map(proof => proof.canonicalId)))
  const retirements: TrackRetirement[] = []
  let unprovenCopies = 0
  for (const { source, target } of pairs) {
    const proof = await verifyPrivateTrackRetirement(verifiedContent(source.row, maximum), verifiedContent(target.row, maximum), owner, source.row.key, target.row.key)
    if (!proof) { unprovenCopies++; continue }
    retirements.push({ sourceKey: source.row.key, sourceHash: source.row.hash, targetKey: target.row.key, targetHash: target.row.hash, proof })
  }
  return { retirements, blockedCopies, unprovenCopies }
}

export const trackLibraryRepair: DatabaseMigration = {
  async plan(after, phase): Promise<MigrationPlan | undefined> {
    phase('discover-account')
    const config = getConfig()
    const tracks = cosmosContainer(config, 'tracks')
    const owner = await discoverNextMigrationAccount(tracks, after)
    if (!owner) return undefined
    try { await requireActiveAccount(cosmosContainer(config, 'players'), owner) }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 410) throw error
      return { next: owner, operations: 0, counts: { skippedAccounts: 1 }, payload: null }
    }
    phase('scan-private-tracks')
    const store = createSyncStore(tracks, owner, 'track')
    const { active, retired, inspected } = await scanTrackLibrary(store)
    const aliases = await resolvePrivateRetirements(Object.fromEntries(retired.map(row => [row.key, row.retirement])))
    const { retirements, blockedCopies, unprovenCopies } = await planRetirements(inspected, aliases, owner, store.maximum)
    const allAliases = await resolvePrivateRetirements({ ...aliases, ...Object.fromEntries(retirements.map(row => [row.sourceKey, row.proof])) })
    const activeIds = new Set(active.map(row => row.key))
    const recoverable = Object.fromEntries(Object.entries(allAliases).filter(([, proof]) => activeIds.has(proof.canonicalId)))
    phase('plan-record-copies')
    const records = (await Promise.all([
      planRecordCopies(createSyncStore(cosmosContainer(config, 'records'), owner, 'score'), recoverable),
      planRecordCopies(createSyncStore(cosmosContainer(config, 'ghosts'), owner, 'ghost'), recoverable),
    ])).flat().slice(0, 40)
    // Copy validated records first. Replan before retiring any track.
    const batch = records.length ? [] : retirements.slice(0, 10)
    const payload: RepairPayload = { retirements: batch, records }
    return { next: owner, operations: batch.length + records.length, payload, counts: {
      accounts: 1, ...summarizeTrackLibrary(inspected), activeTracks: active.length,
      pendingRetirements: retirements.length, pendingRecordCopies: records.length,
      blockedCopies, unprovenCopies, missingRetirementTargets: Object.keys(allAliases).length - Object.keys(recoverable).length,
    } }
  },
  async apply(plan, phase) {
    const config = getConfig()
    const owner = plan.next
    const payload = plan.payload as RepairPayload
    const players = cosmosContainer(config, 'players')
    let copied = 0, retired = 0
    phase('copy-personal-records')
    for (const record of payload.records) {
      await requireActiveAccount(players, owner)
      const store = createSyncStore(cosmosContainer(config, record.kind === 'score' ? 'records' : 'ghosts'), owner, record.kind)
      await commitRecordCopy(store, record)
      copied++
    }
    phase('commit-retirement')
    const store = createSyncStore(cosmosContainer(config, 'tracks'), owner, 'track')
    for (const row of payload.retirements) {
      await requireActiveAccount(players, owner)
      await commitTrackRetirement(store, row)
      retired++
    }
    return { applied: copied + retired, counts: { copied, retired } }
  },
}
