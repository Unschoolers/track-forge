import type { ApiConfig } from '../../infrastructure/config.js'
import { cupDisplayTitle } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { createCupRepository } from '../../cups/cupPartitionRepository.js'
import { requirePartitionGate, partitionSelection, cupConflict } from '../../cups/cupPartitionParticipant.js'
import { preparePartitionedHandoff } from '../../cups/cupPartitionHandoff.js'
import { PARTITION_PUBLICATION_BUFFER_MS } from '../../cups/cupPartitionCalendar.js'
import { cupShiftedAdvanceReleasePolicy, requireCupShiftedAdvanceRelease } from '../../cups/cupPublicationRelease.js'
import { withCupScheduleLock, type CupScheduleGuard } from '../../cups/cupScheduleLock.js'
import { requireSeasonSafeCupShift } from '../seasons/cupShifts.js'

const WEEK_MS = 7 * 86_400_000

async function selection(config: ApiConfig, week: number) {
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  return { gate, configuration: await partitionSelection(repository, gate) }
}

type Selection = Awaited<ReturnType<typeof selection>>
function plan(current: Selection, next: Selection, cutoff: number) {
  const a = current.gate.document, b = next.gate.document
  return { schemaVersion: 1 as const, calendarShifted: true as const,
    previous: { week: a.state.week, revision: a.revision, startsAt: a.effectiveWindow.startsAt, endsAt: cutoff },
    next: { week: b.state.week, revision: b.revision, startsAt: cutoff, endsAt: cutoff + WEEK_MS } }
}

function ready(current: Selection, next: Selection, now: number) {
  const a = current.gate.document, b = next.gate.document
  return now >= a.effectiveWindow.startsAt && now < a.effectiveWindow.endsAt - PARTITION_PUBLICATION_BUFFER_MS &&
    a.effectiveWindow.endsAt === b.effectiveWindow.startsAt && !a.outgoingHandoff && !a.state.finalization &&
    !b.outgoingHandoff && !b.state.finalization && b.state.writers.length === 0 &&
    a.state.writers.every(writer => writer.proof && writer.proof.receivedAt <= now)
}

export async function previewPartitionedCupAdvance(config: ApiConfig, week: number, now: number) {
  await requireSeasonSafeCupShift(config, week)
  const [current, next] = await Promise.all([selection(config, week), selection(config, week + 7)])
  return { plan: plan(current, next, now + 1), previousTitle: cupDisplayTitle(current.configuration),
    nextTitle: cupDisplayTitle(next.configuration), previousCar: current.configuration.snapshot.car,
    nextCar: next.configuration.snapshot.car, rewards: 'normal-podium' as const,
    releasePolicy: cupShiftedAdvanceReleasePolicy(), ready: ready(current, next, now) }
}

interface AdvanceCommand {
  readonly week: number
  readonly previousRevision: string
  readonly nextRevision: string
}
export async function executePartitionedCupAdvance(config: ApiConfig, command: AdvanceCommand, body: Record<string, unknown>, clock = Date.now) {
  requireCupShiftedAdvanceRelease(body)
  return withCupScheduleLock(config, { action: 'advance', week: command.week }, (beforeWrite, guard) =>
    applyAdvance(config, command, clock, beforeWrite, guard))
}

async function applyAdvance(config: ApiConfig, command: AdvanceCommand, clock: () => number, beforeWrite: () => void, guard: CupScheduleGuard) {
  const [current, next] = await Promise.all([selection(config, command.week), selection(config, command.week + 7)])
  const a = current.gate.document, b = next.gate.document
  if (a.revision !== command.previousRevision || b.revision !== command.nextRevision)
    return cupConflict('Cup selection changed. Review both Cups again.')
  const existing = a.outgoingHandoff
  if (!existing && !ready(current, next, clock())) return cupConflict('Cup is not ready to advance.')
  if (!existing) await requireSeasonSafeCupShift(config, command.week, 'current')
  const handoff = await preparePartitionedHandoff(config, { week: command.week, revision: a.revision, nextRevision: b.revision,
    originalEnd: existing?.originalEnd ?? a.effectiveWindow.endsAt, cutoff: existing?.cutoff ?? clock() + 1,
    cascade: true, immediate: true }, clock, beforeWrite, guard)
  return plan(current, next, handoff.cutoff)
}
