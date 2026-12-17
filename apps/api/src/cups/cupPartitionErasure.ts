import type { ApiConfig } from '../infrastructure/config.js'
import { resolveCupProofWriter, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { createCupRepository, type CupWrite } from './cupPartitionRepository.js'
import { commitPartitionedCupMutation } from './cupPartitionSchedule.js'
import { participantId, requirePartitionGate, readParticipant, PARTITION_RETRIES, type ErasedParticipant, type ParticipantDocument } from './cupPartitionParticipant.js'
import { verifiedCupScoreAddress, nextRetirement, type StoredScore } from './cupVerifiedScoreRetirement.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'
import { markCupOwnerErasure } from './cupOwnerInventory.js'
import { isDigest } from '../tracks/trackBackup.js'

const PAGE_SIZE = 12
const PAYLOAD_KINDS = new Set(['official-cup-proof', 'official-cup-round-ghost', 'official-cup-completed-attempt', 'cup-completion-intent'])

function withoutOwnerReservations(state: CupLifecycle, userId: string) {
  let next = state
  for (const writer of state.writers) {
    if (writer.proof?.userId !== userId) continue
    const released = resolveCupProofWriter(next, writer.token, writer.proof)
    if (!released) throw new Error('Cup deletion reservation changed.')
    next = released
  }
  return next
}

/** Even an inventory with no attempt yet needs a tombstone: the original
 * issuer might still be in flight. Gate CAS invalidates all stale workers. */
async function establishErasure(config: ApiConfig, ref: OrderedAttemptRef) {
  const repository = createCupRepository(config, ref.week)
  const id = participantId(ref)
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const gate = await requirePartitionGate(repository, ref.week)
    const existing = await repository.read<ParticipantDocument | ErasedParticipant>(id, gate.sessionToken)
    if (existing?.document.kind === 'official-cup-erasure') return
    const participant = await readParticipant(repository, ref, gate.sessionToken)
    if (existing && participant?.etag !== existing.etag) continue
    const address = verifiedCupScoreAddress(ref.userId, ref.week)
    const score = await repository.read<StoredScore>(address.id, gate.sessionToken)
    const retired = nextRetirement(address, score?.document, ref.userId, gate.document.revision, true)
    const document: ErasedParticipant = { id, kind: 'official-cup-erasure', ttl: -1 }
    const writes: CupWrite[] = [existing ? { kind: 'replace', document, etag: existing.etag } : { kind: 'create', document }]
    if (retired) writes.push(score ? { kind: 'replace', document: retired, etag: score.etag } : { kind: 'create', document: retired })
    const state = withoutOwnerReservations(gate.document.state, ref.userId)
    if (await commitPartitionedCupMutation(repository, gate, state, writes)) return
  }
  throw new Error('Cup erasure gate changed repeatedly.')
}

interface OwnedPayload { id: string; kind: string; userId: string; _etag: string }

/** Bounded shrinking partition query with the tombstone observation's token.
 * Only the fenced owner can disappear here; no empty cross-partition scan. */
async function drainPayloadPage(config: ApiConfig, ref: OrderedAttemptRef): Promise<boolean> {
  const repository = createCupRepository(config, ref.week)
  for (let retry = 0; retry < PARTITION_RETRIES; retry++) {
    const gate = await requirePartitionGate(repository, ref.week)
    const tombstone = await repository.read<ErasedParticipant>(participantId(ref), gate.sessionToken)
    if (tombstone?.document.kind !== 'official-cup-erasure') throw new Error('Cup erasure fence missing.')
    const rows = await repository.query<OwnedPayload>({
      query: `SELECT TOP ${PAGE_SIZE} c.id,c.kind,c.userId,c._etag FROM c WHERE c.userId = @user`,
      parameters: [{ name: '@user', value: ref.userId }],
    }, { sessionToken: tombstone.sessionToken, maxItemCount: PAGE_SIZE })
    if (rows.length > PAGE_SIZE || rows.some(row => row.userId !== ref.userId || !isDigest(row.id) ||
        !row._etag || !PAYLOAD_KINDS.has(row.kind))) throw new Error('Unexpected Cup erasure payload.')
    if (!rows.length) return true
    const writes = rows.map(row => ({ kind: 'delete' as const, id: row.id, etag: row._etag }))
    if (await commitPartitionedCupMutation(repository, gate, gate.document.state, writes)) return false
  }
  throw new Error('Cup payload erasure changed repeatedly.')
}

/** One bounded step; retain inventory until all payloads are drained.
 * Rank facts survive anonymously but cannot authorize rewards. */
export async function erasePartitionedCupStep(config: ApiConfig, ref: OrderedAttemptRef): Promise<boolean> {
  await markCupOwnerErasure(config, ref)
  await establishErasure(config, ref)
  if (!await drainPayloadPage(config, ref)) return false
  await markCupOwnerErasure(config, ref, true)
  return true
}
