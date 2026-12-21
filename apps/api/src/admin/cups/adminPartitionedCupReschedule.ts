import type { ApiConfig } from '../../infrastructure/config.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { HttpError } from '../../http/httpError.js'
import { isWeeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { isDigest } from '../../tracks/trackBackup.js'
import { usesCupPartition } from '../../cups/cupStorageLocation.js'
import { createCupRepository } from '../../cups/cupPartitionRepository.js'
import { cupConflict, requirePartitionGate } from '../../cups/cupPartitionParticipant.js'
import { preparePartitionedHandoff } from '../../cups/cupPartitionHandoff.js'
import { withCupScheduleLock, type CupScheduleGuard } from '../../cups/cupScheduleLock.js'
import { requireCupCalendarRelease } from '../../cups/cupPublicationRelease.js'
import { requireSeasonSafeCupShift } from '../seasons/cupShifts.js'

const DAY_MS = 86_400_000

function commandFromBody(body: Record<string, unknown>) {
  const { week, revision, precedingRevision, expectedStart, startsAt } = body
  if (body.action !== 'reschedule-published' || body.confirmed !== true || !isWeeklyCupId(week) ||
      !isDigest(revision) || !isDigest(precedingRevision) || typeof expectedStart !== 'number' ||
      !Number.isSafeInteger(expectedStart) || typeof startsAt !== 'number' ||
      !Number.isSafeInteger(startsAt) || startsAt % DAY_MS !== 0 || startsAt >= expectedStart)
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact future Cup and an earlier UTC start date.')
  if (!usesCupPartition(week - 7)) return cupConflict('The preceding Cup belongs to the historical calendar.')
  return { week, revision, precedingRevision, expectedStart, startsAt }
}

export async function reschedulePublishedCup(config: ApiConfig, body: Record<string, unknown>, clock = Date.now) {
  const command = commandFromBody(body)
  requireCupCalendarRelease(body)
  return withCupScheduleLock(config, { action: 'reschedule', week: command.week }, (beforeWrite, guard) =>
    applyReschedule(config, command, clock, beforeWrite, guard))
}

async function applyReschedule(config: ApiConfig, command: ReturnType<typeof commandFromBody>,
  clock: () => number, beforeWrite: () => void, guard: CupScheduleGuard) {
  const { week, revision, precedingRevision, expectedStart, startsAt } = command
  if (!guard.tail || guard.tail.week < week) return cupConflict('The target is outside the committed calendar.')
  const [previous, target] = await Promise.all([
    requirePartitionGate(createCupRepository(config, week - 7), week - 7),
    requirePartitionGate(createCupRepository(config, week), week),
  ])
  const a = previous.document, b = target.document
  if (a.revision !== precedingRevision || b.revision !== revision)
    return cupConflict('Cup selection changed. Refresh the calendar.')
  const existing = a.outgoingHandoff
  if (!existing && (a.effectiveWindow.endsAt !== expectedStart || b.effectiveWindow.startsAt !== expectedStart))
    return cupConflict('Cup dates changed. Refresh the calendar.')
  if (!existing) await requireSeasonSafeCupShift(config, week - 7, 'current')
  await preparePartitionedHandoff(config, { week: week - 7, revision: precedingRevision, nextRevision: revision,
    originalEnd: expectedStart, cutoff: startsAt, cascade: true, futureCorrection: true }, clock, beforeWrite, guard)
  return { week, revision, startsAt }
}
