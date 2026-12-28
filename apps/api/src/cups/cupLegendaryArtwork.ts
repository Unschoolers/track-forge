import { CUP_WEEK_DAYS } from '../../../../src/domain/race/adminCupCalendar.js'
import { decodeAssetRef } from '../../../../src/domain/contentStudio/cardBackground.js'
import { decodeRacerRef } from '../../../../src/domain/contentStudio/racers.js'
import { isWeeklyCupId, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { stable } from '../admin/contentHash.js'
import { hasReleasedRacer, saveCupLegendaryArtwork } from '../admin/racerStore.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isDigest } from '../tracks/trackBackup.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import type { CupManifest } from './cupManifestRecord.js'
import { cupConflict, readPartitionedSelectionManifest, requirePartitionGate } from './cupPartitionParticipant.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { usesCupPartition } from './cupStorageLocation.js'


function replacementCommand(body: Record<string, unknown>) {
  const { week, revision, sourceRacerRevision } = body
  const artwork = decodeAssetRef(body.artwork)
  if (body.action !== 'replace-legendary-artwork' || body.confirmed !== true || !isWeeklyCupId(week) ||
      !isDigest(revision) || !artwork || (sourceRacerRevision !== undefined && !isDigest(sourceRacerRevision)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact Cup and replacement artwork revisions.')
  try { return { week, revision, artwork, sourceRacerRevision, expectedRacer: decodeRacerRef(body.expectedRacer) } }
  catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid assigned racer revision.') }
}

export const CUP_ARTWORK_DISTRIBUTION_STARTED = 'Placement reward distribution has started.'

export async function cupLegendaryArtworkEditStatus(manifest: CupManifest, endsAt: number, frozen: boolean, now: number) {
  if (!manifest.racerReward || !usesCupPartition(manifest.snapshot.week) || !isVerifiedCup(manifest.snapshot) || manifest.admission === 'closed') return {}
  if (await racerDistributionStarted(manifest, endsAt, frozen, now))
    return { legendaryArtworkEditUnavailableReason: CUP_ARTWORK_DISTRIBUTION_STARTED }
  return { legendaryArtworkEditAvailable: true as const }
}

/** Legacy selections may have released a racer before the per-Cup fence existed. */
async function racerDistributionStarted(manifest: CupManifest, endsAt: number, frozen: boolean, now: number): Promise<boolean> {
  if (manifest.racerAwardDistribution === 'started') return true
  if (manifest.racerAwardDistribution === 'pending' || !manifest.racerReward || !frozen || now < endsAt + PODIUM_SETTLEMENT_GRACE_MS)
    return false
  return hasReleasedRacer(manifest.racerReward)
}

async function requireRecentCup(config: ApiConfig, week: number, now: number): Promise<void> {
  if (!usesCupPartition(week) || week < await activeCupWeek(config, now) - CUP_WEEK_DAYS)
    cupConflict('Choose a scheduled, active or most recently finished Cup.')
}

export async function replaceCupLegendaryArtwork(config: ApiConfig, body: Record<string, unknown>, clock = Date.now): Promise<CupManifest> {
  const { week, revision, artwork, expectedRacer, sourceRacerRevision } = replacementCommand(body)
  await requireRecentCup(config, week, clock())
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  const previous = await readPartitionedSelectionManifest(repository, gate)
  if (previous.revision !== revision || stable(previous.racerReward) !== stable(expectedRacer) || !isVerifiedCup(previous.snapshot))
    return cupConflict('Cup reward changed. Refresh the calendar.')
  const { effectiveWindow, state } = gate.document
  if (await racerDistributionStarted(previous, effectiveWindow.endsAt, state.finalization?.frozenTimes !== undefined, clock()))
    return cupConflict(CUP_ARTWORK_DISTRIBUTION_STARTED)
  const racerReward = await saveCupLegendaryArtwork(week, expectedRacer, artwork, sourceRacerRevision)
  if (racerReward.revision === expectedRacer.revision) return previous
  await requireRecentCup(config, week, clock())
  const { _etag, ...document } = previous
  const next: CupManifest = { ...document, racerReward, racerAwardDistribution: 'pending' }
  if (!await repository.commit([{ kind: 'replace', document: next, etag: _etag }]))
    return cupConflict('Cup award changed concurrently. Refresh the calendar.')
  return next
}
