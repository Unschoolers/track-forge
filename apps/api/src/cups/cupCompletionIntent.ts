import { digest } from '../tracks/trackBackup.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'

export interface CompletionIntent {
  readonly id: string
  readonly kind: 'cup-completion-intent'
  readonly ttl: -1
  readonly userId: string
  readonly week: number
  readonly revision: string
  readonly projectionId: string
  readonly forgeAcceptedAt?: number
  readonly forgeSeasonId?: string
}

export function completionId(ref: OrderedAttemptRef) {
  return digest(JSON.stringify(['cup-completion-intent-v1', ref.week, ref.userId]))
}
