import { digest } from '../tracks/trackBackup.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'

export function cupRoundProjectionId(row: OrderedCupAttempt, jobId: string): string {
  return digest(JSON.stringify(['official-cup-round-receipt', row.id, row.attempt.id, jobId]))
}
