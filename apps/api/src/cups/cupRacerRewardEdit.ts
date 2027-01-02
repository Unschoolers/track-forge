import { CUP_WEEK_DAYS } from '../../../../src/domain/race/adminCupCalendar.js'
import { decodeAssetRef } from '../../../../src/domain/contentStudio/cardBackground.js'
import { decodeRacerRef, type RacerRef } from '../../../../src/domain/contentStudio/racers.js'
import { isWeeklyCupId, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { stable } from '../admin/contentHash.js'
import { hasReleasedRacer, requirePublishedRacer, saveCupLegendaryArtwork } from '../admin/racerStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isDigest } from '../tracks/trackBackup.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import type { CupEditCommitted, CupManifest } from './cupManifestRecord.js'
import { cupConflict, readPartitionedSelectionManifest, requirePartitionGate } from './cupPartitionParticipant.js'
import { createCupRepository } from './cupPartitionRepository.js'
import type { ObservedCupGate } from './cupPartitionSchedule.js'
import { usesCupPartition } from './cupStorageLocation.js'

interface RacerSelection {
  readonly week: number
  readonly revision: string
  readonly expectedRacer: RacerRef | null
}

function selectionCommand(body: Record<string, unknown>): RacerSelection {
  const { week, revision, expectedRacer } = body
  if (body.confirmed !== true || !isWeeklyCupId(week) || !isDigest(revision))
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact Cup and racer revisions.')
  return { week, revision, expectedRacer: decodeNullableRacer(expectedRacer) }
}

function decodeNullableRacer(value: unknown): RacerRef | null {
  try { return value === null ? null : decodeRacerRef(value) }
  catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer selection.') }
}

function replacementCommand(body: Record<string, unknown>) {
  const { sourceRacerRevision } = body
  const selection = selectionCommand(body)
  const artwork = decodeAssetRef(body.artwork)
  if (body.action !== 'replace-legendary-artwork' || !selection.expectedRacer || !artwork ||
      (sourceRacerRevision !== undefined && !isDigest(sourceRacerRevision)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact Cup and replacement artwork revisions.')
  return { selection, artwork, sourceRacerRevision, base: selection.expectedRacer }
}

const DISTRIBUTION_STARTED = 'Placement reward distribution has started.'
const LEGACY_DISTRIBUTION_UNCERTAIN = 'Placement distribution may have started for this Cup.'

export async function cupRacerRewardEditStatus(manifest: CupManifest, endsAt: number, hasFrozenEntrants: boolean, now: number) {
  if (!usesCupPartition(manifest.snapshot.week) || !isVerifiedCup(manifest.snapshot) || manifest.admission === 'closed') return {}
  const reason = await distributionBlock(manifest, endsAt, hasFrozenEntrants, now)
  if (reason) return { racerEditUnavailableReason: reason,
    ...(manifest.racerReward ? { legendaryArtworkEditUnavailableReason: reason } : {}) }
  return { racerEditAvailable: true as const, ...(manifest.racerReward ? { legendaryArtworkEditAvailable: true as const } : {}) }
}

/** Old default prizes wrote directly to player inventories without a Cup release marker. */
async function distributionBlock(manifest: CupManifest, endsAt: number, hasFrozenEntrants: boolean, now: number): Promise<string | undefined> {
  if (manifest.racerAwardDistribution === 'started') return DISTRIBUTION_STARTED
  if (manifest.racerAwardDistribution === 'pending' || !hasFrozenEntrants || now < endsAt + PODIUM_SETTLEMENT_GRACE_MS) return
  if (!manifest.racerReward) return LEGACY_DISTRIBUTION_UNCERTAIN
  if (await hasReleasedRacer(manifest.racerReward)) return DISTRIBUTION_STARTED
}

async function requireDistributionOpen(manifest: CupManifest, { document }: ObservedCupGate, now: number) {
  const { effectiveWindow: { endsAt }, state } = document
  const hasFrozenEntrants = Boolean((state.finalization?.frozenTimes ?? state.committed?.frozenTimes)?.length)
  const reason = await distributionBlock(manifest, endsAt, hasFrozenEntrants, now)
  if (reason) cupConflict(reason)
}

async function requireRecentCup(config: ApiConfig, week: number, now: number): Promise<void> {
  if (!usesCupPartition(week) || week < await activeCupWeek(config, now) - CUP_WEEK_DAYS)
    cupConflict('Choose a scheduled, active or most recently finished Cup.')
}

export async function replaceCupLegendaryArtwork(config: ApiConfig, body: Record<string, unknown>, clock = Date.now,
  committed?: CupEditCommitted): Promise<CupManifest> {
  const { selection, artwork, base, sourceRacerRevision } = replacementCommand(body)
  return editRacerSelection(config, selection, clock, () => saveCupLegendaryArtwork(selection.week, base, artwork, sourceRacerRevision), committed)
}

export async function editCupRacerReward(config: ApiConfig, body: Record<string, unknown>, clock = Date.now,
  committed?: CupEditCommitted): Promise<CupManifest> {
  if (body.action !== 'edit-racer-reward') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer action.')
  const selection = selectionCommand(body)
  const reward = decodeNullableRacer(body.racerReward)
  return editRacerSelection(config, selection, clock, async () => {
    if (reward) await requirePublishedRacer(reward)
    return reward
  }, committed)
}

function sameRacer(left: RacerRef | null | undefined, right: RacerRef | null): boolean {
  return stable(left ?? null) === stable(right)
}

async function editRacerSelection(config: ApiConfig, selection: RacerSelection, clock: () => number,
  resolveRacer: () => Promise<RacerRef | null>, committed?: CupEditCommitted): Promise<CupManifest> {
  const { week, revision, expectedRacer } = selection
  await requireRecentCup(config, week, clock())
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  const previous = await readPartitionedSelectionManifest(repository, gate)
  if (previous.revision !== revision || !sameRacer(previous.racerReward, expectedRacer) || !isVerifiedCup(previous.snapshot))
    return cupConflict('Cup reward changed. Refresh the calendar.')
  await requireDistributionOpen(previous, gate, clock())
  const racerReward = await resolveRacer()
  if (sameRacer(previous.racerReward, racerReward)) return previous
  await requireRecentCup(config, week, clock())
  if (previous.racerAwardDistribution === undefined)
    await requireDistributionOpen(previous, await requirePartitionGate(repository, week), clock())
  const { _etag, racerReward: _previousRacer, ...document } = previous
  const next: CupManifest = { ...document, racerAwardDistribution: 'pending', ...(racerReward ? { racerReward } : {}) }
  if (!await repository.commit([{ kind: 'replace', document: next, etag: _etag }]))
    return cupConflict('Cup award changed concurrently. Refresh the calendar.')
  await committed?.(week, _etag)
  return next
}
