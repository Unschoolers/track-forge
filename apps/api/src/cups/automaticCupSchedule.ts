import { HTTP_STATUS } from '../http/httpStatus.js'
import { isWeeklyCupId, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cupSnapshotRevision } from './historicalCupManifest.js'
import { createFutureCupManifest, readCupManifest, type CupManifest } from './weeklyCupManifestStore.js'
import { HttpError } from '../http/http.js'
import { requireCupPublicationRelease } from './cupPublicationRelease.js'
import { requireLegacyCupCompetition, usesCupPartition } from './cupStorageLocation.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'

const ROLLOVER_BUFFER_MS = 5 * 60_000

/** Create only: a competing owner or scheduler may win, but its selection
 * must never be overwritten. Storage and validation failures propagate. */
async function ensureFutureCup(config: ApiConfig, week: number, now: number, created?: (row: CupManifest) => Promise<void>): Promise<CupManifest> {
  requireLegacyCupCompetition(week)
  const existing = await readCupManifest(config, week)
  if (existing) return existing
  const snapshot = weeklyCup(week)
  if (snapshot.startsAt <= now + ROLLOVER_BUFFER_MS) throw new HttpError(HTTP_STATUS.conflict, 'Too close to Cup rollover.')
  let createdManifest: CupManifest
  try { createdManifest = await createFutureCupManifest(config, snapshot, now) }
  catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error
    const winner = await readCupManifest(config, week)
    if (!winner) throw error
    return winner
  }
  await created?.(createdManifest)
  return createdManifest
}

/** The first managed week is an explicit owner data operation, not a feature
 * flag. It freezes only the next automatic forecast; active legacy weeks
 * may already have admitted scores and must never be initialized here. */
export async function initializeAutomaticCup(config: ApiConfig, body: Record<string, unknown>, now = Date.now(),
  created?: (row: CupManifest) => Promise<void>) {
  requireCupPublicationRelease(body)
  const week = await activeCupWeek(config, now) + 7
  if (!isWeeklyCupId(week) || body.week !== week || body.confirmed !== cupSnapshotRevision(weeklyCup(week)))
    throw new HttpError(HTTP_STATUS.conflict, 'Confirm the exact next automatic Cup forecast.')
  const manifest = await ensureFutureCup(config, week, now, created)
  if (manifest.revision !== body.confirmed) throw new HttpError(HTTP_STATUS.conflict, 'The next Cup has already been scheduled. Refresh the calendar.')
  return manifest
}

/** A bounded two-week horizon. An existing current or next managed manifest
 * proves the owner has already initialized the server-managed schedule.
 * Never bootstrap from a legacy fallback or retroactively create a week. */
export async function maintainAutomaticCups(config: ApiConfig, clock = Date.now): Promise<number> {
  const now = clock()
  const current = await activeCupWeek(config, now)
  if (!isWeeklyCupId(current) || usesCupPartition(current + 7)) return 0
  const [active, next] = await Promise.all([readCupManifest(config, current), readCupManifest(config, current + 7)])
  if ((!active || active.admission === 'closed') && (!next || next.admission === 'closed')) return 0
  let ensured = 0
  for (const week of [current + 7, current + 14]) {
    if (usesCupPartition(week)) continue
    const time = clock()
    if (week * 86400000 <= time + ROLLOVER_BUFFER_MS) continue
    await ensureFutureCup(config, week, time)
    ensured++
  }
  return ensured
}
