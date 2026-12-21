import type { ApiConfig } from '../../infrastructure/config.js'
import { createCupRepository } from '../../cups/cupPartitionRepository.js'
import { requirePartitionGate, cupConflict } from '../../cups/cupPartitionParticipant.js'
import { withCupScheduleLock, type CupScheduleGuard } from '../../cups/cupScheduleLock.js'
import { preparePartitionedHandoff } from '../../cups/cupPartitionHandoff.js'
import { requireSeasonSafeCupShift } from '../seasons/cupShifts.js'

interface EndEdit {
  readonly week: number
  readonly revision: string
  readonly expectedEnd: number
  readonly endsAt: number
}

/** Only a selected adjacent competition may inherit an earlier start.
 * An exact retry reconciles the same durable cutoff, including after rollover. */
export async function editPartitionedCupEnd(config: ApiConfig, command: EndEdit, clock = Date.now) {
  return withCupScheduleLock(config, { action: 'end-edit', week: command.week }, (beforeWrite, guard) =>
    applyEndEdit(config, command, clock, beforeWrite, guard))
}

async function applyEndEdit(config: ApiConfig, command: EndEdit, clock: () => number, beforeWrite: () => void, guard: CupScheduleGuard) {
  const { week, revision, expectedEnd, endsAt } = command
  if (endsAt % 86_400_000 !== 0) return cupConflict('Choose a UTC midnight end date.')
  const current = await requirePartitionGate(createCupRepository(config, week), week)
  const { effectiveWindow, outgoingHandoff } = current.document
  if (current.document.revision !== revision) return cupConflict('Cup revision changed. Refresh the calendar.')
  const originalEnd = outgoingHandoff?.originalEnd ?? effectiveWindow.endsAt
  if (originalEnd !== expectedEnd) return cupConflict('Cup end date changed. Refresh the calendar.')
  const next = await requirePartitionGate(createCupRepository(config, week + 7), week + 7)
  if (!outgoingHandoff) await requireSeasonSafeCupShift(config, week, 'current')
  const confirmed = { week, revision, originalEnd, cutoff: endsAt, nextRevision: next.document.revision, cascade: true as const }
  await preparePartitionedHandoff(config, confirmed, clock, beforeWrite, guard)
  return { week, revision, startsAt: effectiveWindow.startsAt, endsAt }
}
