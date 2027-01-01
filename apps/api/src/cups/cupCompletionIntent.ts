import { digest, isDigest } from '../tracks/trackBackup.js'
import { MAX_VERIFIED_CUP_STARTS } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { MAX_CUP_ROUNDS } from '../../../../src/domain/race/cupLineup.js'
import { validCupDriftProgressFact, type CupDriftProgressFact } from '../progression/driftCupProgressFact.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'

export interface CompletionIntent {
  readonly id: string
  readonly kind: 'cup-completion-intent'
  readonly ttl: -1
  readonly userId: string
  readonly week: number
  readonly revision: string
  readonly projectionId: string
  readonly driftRounds?: readonly CupDriftProgressFact[]
  readonly forgeAcceptedAt?: number
  readonly forgeSeasonId?: string
}

export function completionId(ref: OrderedAttemptRef) {
  return digest(JSON.stringify(['cup-completion-intent-v1', ref.week, ref.userId]))
}


export function validDriftCompletionRounds(rounds: CompletionIntent['driftRounds']): boolean {
  return rounds === undefined || (Array.isArray(rounds) && rounds.length <= MAX_VERIFIED_CUP_STARTS * MAX_CUP_ROUNDS &&
    rounds.every(validCupDriftProgressFact) && new Set(rounds.map(round => round.jobId)).size === rounds.length)
}

export function validCompletionIntent(intent: CompletionIntent, ref: OrderedAttemptRef, revision: string): boolean {
  return intent.id === completionId(ref) && intent.kind === 'cup-completion-intent' && intent.ttl === -1 &&
    intent.userId === ref.userId && intent.week === ref.week && intent.revision === revision &&
    isDigest(intent.projectionId) && validDriftCompletionRounds(intent.driftRounds)
}

export function mergeDriftCompletionRounds(previous: CompletionIntent['driftRounds'], additions: readonly CupDriftProgressFact[]) {
  if (!additions.length) return previous
  const merged = [...(previous ?? [])]
  for (const round of additions) {
    const existing = merged.find(saved => saved.jobId === round.jobId)
    if (existing && JSON.stringify(existing) !== JSON.stringify(round)) throw new Error('Drift completion evidence changed.')
    if (!existing) merged.push(round)
  }
  if (!validDriftCompletionRounds(merged)) throw new Error('Invalid Drift completion evidence.')
  return merged.length === previous?.length ? previous : merged
}
