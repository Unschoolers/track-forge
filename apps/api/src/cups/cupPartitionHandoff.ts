import type { ApiConfig } from '../infrastructure/config.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { commitPartitionedCalendarChange, readPartitionedCupGate } from './cupPartitionSchedule.js'
import { cupConflict, PARTITION_RETRIES, partitionSelection, requirePartitionGate } from './cupPartitionParticipant.js'
import { decodeCupHandoff, sameCupHandoff, type CupHandoff } from './cupHandoffIdentity.js'
import { naturalPartitionedWindow, PARTITION_PUBLICATION_BUFFER_MS, requireCompletedIncomingCascade } from './cupPartitionCalendar.js'
import { CupScheduleBusyError, withCupScheduleLock, type CupScheduleGuard } from './cupScheduleLock.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'

async function observe(config: ApiConfig, week: number) {
  const repository = createCupRepository(config, week)
  return { repository, gate: await requirePartitionGate(repository, week) }
}
type Observation = Awaited<ReturnType<typeof observe>>
const WEEK_MS = 7 * 86_400_000
const MAX_CASCADE_STEPS = 64

function validatePredecessor(current: Observation, handoff: CupHandoff, now: number) {
  const { revision, effectiveWindow, state } = current.gate.document
  const natural = naturalPartitionedWindow(handoff.week)
  if (revision !== handoff.revision || effectiveWindow.endsAt !== handoff.originalEnd ||
      (!handoff.cascade && (handoff.originalEnd !== natural.endsAt || now < natural.startsAt)) ||
      !editableWindow(handoff, effectiveWindow.startsAt, now) || !validHandoffTime(handoff, now) ||
      state.committed || state.finalization || state.advanceToken !== null)
    cupConflict('Cup schedule changed or the cutoff is too close.')
  if (handoff.futureCorrection && state.writers.length) cupConflict('A future Cup already has accepted work.')
  if (state.writers.some(writer => !writer.proof || writer.proof.receivedAt >= handoff.cutoff))
    cupConflict('Cup has an incompatible admission reservation.')
}

function editableWindow(handoff: CupHandoff, startsAt: number, now: number): boolean {
  return handoff.futureCorrection ? now + PARTITION_PUBLICATION_BUFFER_MS < startsAt && handoff.cutoff > startsAt : now >= startsAt
}

function validHandoffTime(handoff: CupHandoff, now: number): boolean {
  return handoff.immediate ? now < handoff.originalEnd - PARTITION_PUBLICATION_BUFFER_MS : handoff.cutoff > now + PARTITION_PUBLICATION_BUFFER_MS
}

async function requireVerifiedGate(observed: Observation) {
  const selection = await partitionSelection(observed.repository, observed.gate)
  if (!isVerifiedCup(selection.snapshot)) cupConflict('Verified Cup selection required.')
}

async function validateSuccessor(config: ApiConfig, handoff: CupHandoff) {
  const next = await observe(config, handoff.week + 7)
  const { revision, effectiveWindow, incomingHandoff, outgoingHandoff, state } = next.gate.document
  const natural = naturalPartitionedWindow(handoff.week + 7)
  const expectedEnd = handoff.cascade ? handoff.originalEnd + WEEK_MS : natural.endsAt
  if (revision !== handoff.nextRevision || (!handoff.cascade && incomingHandoff) || outgoingHandoff ||
      effectiveWindow.startsAt !== handoff.originalEnd || effectiveWindow.endsAt !== expectedEnd ||
      state.writers.length || state.committed || state.finalization || state.advanceToken !== null)
    cupConflict('Successor Cup schedule changed.')
  await requireVerifiedGate(next)
}

/** Only the durable, irreversible predecessor authorization may move the
 * successor start. CAS conflicts are retried; ambiguous writes propagate so
 * the same operation can recover from its recorded intent. */
async function applySuccessor(config: ApiConfig, handoff: CupHandoff, clock: () => number): Promise<void> {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const { repository, gate } = await observe(config, handoff.week + 7)
    const { revision, effectiveWindow, incomingHandoff } = gate.document
    if (revision !== handoff.nextRevision) cupConflict('Successor Cup revision changed.')
    if (sameCupHandoff(incomingHandoff, handoff)) return
    if ((!handoff.cascade && incomingHandoff) || effectiveWindow.startsAt !== handoff.originalEnd)
      cupConflict('Successor Cup start changed.')
    if (handoff.cascade && clock() >= effectiveWindow.startsAt)
      cupConflict('Successor already reached its previous start; manual calendar recovery required.')
    await requireVerifiedGate({ repository, gate })
    if (await commitPartitionedCalendarChange(repository, gate, {
      effectiveWindow: { startsAt: handoff.cutoff, endsAt: handoff.cascade ? handoff.cutoff + WEEK_MS : effectiveWindow.endsAt }, incomingHandoff: handoff,
    })) return
  }
  cupConflict('Successor Cup handoff changed. Retry.')
}

async function acknowledge(config: ApiConfig, handoff: CupHandoff): Promise<void> {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const { repository, gate } = await observe(config, handoff.week)
    if (!sameCupHandoff(gate.document.outgoingHandoff, handoff)) throw new Error('Committed Cup handoff changed.')
    if (gate.document.handoffAcknowledged) return
    if (await commitPartitionedCalendarChange(repository, gate, { handoffAcknowledged: true })) return
  }
  cupConflict('Cup handoff acknowledgement changed. Retry.')
}

/** Propagate through the contiguous selected schedule. Each step reduces the
 * prior end before moving the next start. A missing selection is a forecast,
 * not a manifest to create. A later publication uses the shifted predecessor. */
async function propagateCascade(config: ApiConfig, root: CupHandoff, clock: () => number, tailWeek?: number) {
  let command = root
  for (let step = 0; step < MAX_CASCADE_STEPS; step++) {
    await applySuccessor(config, command, clock)
    const week = command.week + 7
    if (week === tailWeek) return
    const next = await readPartitionedCupGate(createCupRepository(config, week + 7), week + 7)
    if (!next) {
      if (tailWeek !== undefined) throw new Error('Selected Cup missing within the committed calendar tail.')
      return
    }
    command = { week, revision: command.nextRevision, nextRevision: next.document.revision,
      cutoff: command.cutoff + WEEK_MS, originalEnd: command.originalEnd + WEEK_MS, cascade: true, cascadeOrigin: root.week }
  }
  cupConflict('Cup calendar cascade exceeds its bounded publication horizon.')
}

async function finishHandoff(config: ApiConfig, handoff: CupHandoff, clock: () => number, guard?: CupScheduleGuard) {
  if (handoff.cascade) await propagateCascade(config, handoff, clock, guard?.tail?.week)
  else await applySuccessor(config, handoff, clock)
  await acknowledge(config, handoff)
  if (handoff.cascade && guard?.tail) guard.setTail({ week: guard.tail.week,
    endsAt: handoff.cutoff + ((guard.tail.week - handoff.week) / 7) * WEEK_MS })
  return handoff
}

/** Internal operator service; public end-edit and advance routes stay fenced.
 * The predecessor shortens first, with the same ETag as proof admission.
 * Previously admitted work survives. Cascading corrections preserve all later durations.
 * Never roll back a committed cutoff, even after a lost acknowledgement. */
export async function preparePartitionedHandoff(config: ApiConfig, command: CupHandoff, clock = Date.now, beforeWrite = () => {}, guard?: CupScheduleGuard) {
  const handoff = decodeCupHandoff(command)
  if (!handoff || handoff.cascadeOrigin !== undefined) return cupConflict('Invalid Cup handoff confirmation.')
  if (guard?.tail && guard.tail.week < handoff.week + 7) return cupConflict('The successor is outside the published calendar.')
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const current = await observe(config, handoff.week)
    const { repository, gate } = current
    const existing = gate.document.outgoingHandoff
    if (existing) {
      if (!sameRootCommand(existing, handoff)) return cupConflict('Cup has a different committed handoff.')
      if (gate.document.handoffAcknowledged) return existing
      beforeWrite()
      return finishHandoff(config, existing, clock, guard)
    }
    await requireCompletedIncomingCascade(config, gate)
    const planned = await planHandoff(config, current, handoff, clock)
    beforeWrite()
    if (await commitPartitionedCalendarChange(repository, gate, {
      effectiveWindow: { ...gate.document.effectiveWindow, endsAt: planned.cutoff }, outgoingHandoff: planned,
    })) return finishHandoff(config, planned, clock, guard)
  }
  return cupConflict('Cup changed during handoff. Retry.')
}

function sameRootCommand(existing: CupHandoff, requested: CupHandoff): boolean {
  return sameCupHandoff(existing, requested.immediate ? { ...requested, cutoff: existing.cutoff } : requested)
}

async function planHandoff(config: ApiConfig, current: Observation, command: CupHandoff, clock: () => number) {
  await requireVerifiedGate(current)
  await validateSuccessor(config, command)
  const now = clock()
  const planned = command.immediate ? { ...command, cutoff: now + 1 } : command
  if (!decodeCupHandoff(planned)) return cupConflict('Invalid Cup cutoff.')
  validatePredecessor(current, planned, now)
  return planned
}

/** Recovery may resume an exact committed authorization after cutoff. A
 * missing successor or conflicting selection is never treated as success. */
export async function recoverPartitionedHandoff(config: ApiConfig, week: number, clock = Date.now) {
  const gate = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!gate?.document.outgoingHandoff || gate.document.handoffAcknowledged) return
  try {
    await withCupScheduleLock(config, { action: 'recover', week }, async (beforeWrite, guard) => {
      const fresh = await readPartitionedCupGate(createCupRepository(config, week), week)
      if (!fresh?.document.outgoingHandoff || fresh.document.handoffAcknowledged) return
      beforeWrite()
      await finishHandoff(config, fresh.document.outgoingHandoff, clock, guard)
    })
  } catch (error) {
    if (!(error instanceof CupScheduleBusyError)) throw error
  }
}
