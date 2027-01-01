import { isDigest } from '../tracks/trackBackup.js'
import type { DriftQuestEvidence } from '../../../../src/domain/race/driftQuestFacts.js'
import { validDriftReplayFields } from '../verification/replayContract.js'
import type { MixedCupRoundResult } from '../../../../src/domain/race/mixedCup.js'

export const CUP_PROOF_LEASE_MS = 60_000
export const CUP_PROOF_RETRY_MS = 15_000
const MAX_ROUND_TIME_MICROS = 300_000_000

export interface CupRoundReceipt {
  readonly timeMicros: number
  readonly driftPoints?: number
  readonly driftQuest?: DriftQuestEvidence
  readonly proofHash: string
  readonly ghostId: string
  readonly ghostDigest: string
  readonly verificationMs: number
}

export function mixedRoundResult(receipt: CupRoundReceipt): MixedCupRoundResult {
  return receipt.driftPoints === undefined ? { kind: 'race', timeMicros: receipt.timeMicros }
    : { kind: 'drift', score: receipt.driftPoints }
}

export type CupProofVerification =
  | { readonly kind: 'leased'; readonly leaseId: string; readonly until: number }
  | { readonly kind: 'retry'; readonly retryAt: number }
  | { readonly kind: 'verified'; readonly receipt: CupRoundReceipt }

export function validCupRoundReceipt(value: CupRoundReceipt): boolean {
  return !!value && Number.isSafeInteger(value.timeMicros) && value.timeMicros > 0 &&
    value.timeMicros <= MAX_ROUND_TIME_MICROS && isDigest(value.proofHash) &&
    isDigest(value.ghostId) && isDigest(value.ghostDigest) &&
    validDriftReplayFields(value.driftPoints, value.driftQuest) &&
    Number.isSafeInteger(value.verificationMs) && value.verificationMs >= 0
}

export function validCupProofVerification(value: CupProofVerification | undefined): boolean {
  if (value === undefined) return true
  if (!value) return false
  switch (value.kind) {
    case 'leased': return /^[a-f0-9-]{36}$/.test(value.leaseId) && Number.isSafeInteger(value.until) && value.until > 0
    case 'retry': return Number.isSafeInteger(value.retryAt) && value.retryAt > 0
    case 'verified': return validCupRoundReceipt(value.receipt)
    default: return false
  }
}

export function cupVerificationAvailable(value: CupProofVerification | undefined, now: number): boolean {
  if (!value) return true
  switch (value.kind) {
    case 'leased': return value.until <= now
    case 'retry': return value.retryAt <= now
    case 'verified': return false
  }
}

export function ownsCupVerificationLease(value: CupProofVerification | undefined, leaseId: string, now: number): boolean {
  return value?.kind === 'leased' && value.leaseId === leaseId && value.until > now
}
