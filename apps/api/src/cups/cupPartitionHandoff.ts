import type { ApiConfig } from '../infrastructure/config.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { commitPartitionedCalendarChange, readPartitionedCupGate } from './cupPartitionSchedule.js'
import { cupConflict, PARTITION_RETRIES, partitionSelection, requirePartitionGate } from './cupPartitionParticipant.js'
import { decodeCupHandoff, sameCupHandoff, type CupHandoff } from './cupHandoffIdentity.js'
import { naturalPartitionedWindow, PARTITION_PUBLICATION_BUFFER_MS } from './cupPartitionCalendar.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'

async function observe(config: ApiConfig, week: number) {
  const repository = createCupRepository(config, week)
  return { repository, gate: await requirePartitionGate(repository, week) }
}
type Observation = Awaited<ReturnType<typeof observe>>

function validatePredecessor(current: Observation, handoff: CupHandoff, now: number) {
  const { revision, effectiveWindow, state } = current.gate.document
  const natural = naturalPartitionedWindow(handoff.week)
  if (revision !== handoff.revision || effectiveWindow.endsAt !== handoff.originalEnd ||
      handoff.originalEnd !== natural.endsAt || now < natural.startsAt ||
      now < effectiveWindow.startsAt || handoff.cutoff <= now + PARTITION_PUBLICATION_BUFFER_MS ||
      state.committed || state.finalization || state.advanceToken !== null)
    cupConflict('Cup schedule changed or the cutoff is too close.')
  if (state.writers.some(writer => !writer.proof || writer.proof.receivedAt >= handoff.cutoff))
    cupConflict('Cup has an incompatible admission reservation.')
}

async function requireVerifiedGate(observed: Observation) {
  const selection = await partitionSelection(observed.repository, observed.gate)
  if (!isVerifiedCup(selection.snapshot)) cupConflict('Verified Cup selection required.')
}

async function validateSuccessor(config: ApiConfig, handoff: CupHandoff) {
  const next = await observe(config, handoff.week + 7)
  const { revision, effectiveWindow, incomingHandoff, outgoingHandoff, state } = next.gate.document
  const natural = naturalPartitionedWindow(handoff.week + 7)
  if (revision !== handoff.nextRevision || incomingHandoff || outgoingHandoff ||
      effectiveWindow.startsAt !== handoff.originalEnd || effectiveWindow.endsAt !== natural.endsAt ||
      state.writers.length || state.committed || state.finalization || state.advanceToken !== null)
    cupConflict('Successor Cup schedule changed.')
  await requireVerifiedGate(next)
}

/** Only the durable, irreversible predecessor authorization may move the
 * successor start. CAS conflicts are retried; ambiguous writes propagate so
 * the same operation can recover from its recorded intent. */
async function applySuccessor(config: ApiConfig, handoff: CupHandoff): Promise<void> {
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const { repository, gate } = await observe(config, handoff.week + 7)
    const { revision, effectiveWindow, incomingHandoff } = gate.document
    if (revision !== handoff.nextRevision) cupConflict('Successor Cup revision changed.')
    if (sameCupHandoff(incomingHandoff, handoff)) return
    if (incomingHandoff || effectiveWindow.startsAt !== handoff.originalEnd)
      cupConflict('Successor Cup start changed.')
    await requireVerifiedGate({ repository, gate })
    if (await commitPartitionedCalendarChange(repository, gate, {
      effectiveWindow: { ...effectiveWindow, startsAt: handoff.cutoff }, incomingHandoff: handoff,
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

async function finishHandoff(config: ApiConfig, handoff: CupHandoff) {
  await applySuccessor(config, handoff)
  await acknowledge(config, handoff)
  return handoff
}

/** Internal operator service; public end-edit and advance routes stay fenced.
 * The predecessor shortens first, with the same ETag as proof admission.
 * Previously admitted work survives; the successor retains its original end.
 * Never roll back a committed cutoff, even after a lost acknowledgement. */
export async function preparePartitionedHandoff(config: ApiConfig, command: CupHandoff, clock = Date.now) {
  const handoff = decodeCupHandoff(command)
  if (!handoff) return cupConflict('Invalid Cup handoff confirmation.')
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const current = await observe(config, handoff.week)
    const { repository, gate } = current
    const existing = gate.document.outgoingHandoff
    if (existing) {
      if (!sameCupHandoff(existing, handoff)) return cupConflict('Cup has a different committed handoff.')
      return finishHandoff(config, existing)
    }
    validatePredecessor(current, handoff, clock())
    await requireVerifiedGate(current)
    await validateSuccessor(config, handoff)
    validatePredecessor(current, handoff, clock())
    if (await commitPartitionedCalendarChange(repository, gate, {
      effectiveWindow: { ...gate.document.effectiveWindow, endsAt: handoff.cutoff }, outgoingHandoff: handoff,
    })) return finishHandoff(config, handoff)
  }
  return cupConflict('Cup changed during handoff. Retry.')
}

/** Recovery may resume an exact committed authorization after cutoff. A
 * missing successor or conflicting selection is never treated as success. */
export async function recoverPartitionedHandoff(config: ApiConfig, week: number) {
  const gate = await readPartitionedCupGate(createCupRepository(config, week), week)
  if (!gate?.document.outgoingHandoff || gate.document.handoffAcknowledged) return
  await finishHandoff(config, gate.document.outgoingHandoff)
}
