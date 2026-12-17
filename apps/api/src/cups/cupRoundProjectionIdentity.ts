import { digest } from '../tracks/trackBackup.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'

export function cupRoundProjectionId(row: OrderedCupAttempt, jobId: string): string {
  return digest(JSON.stringify(['official-cup-round-receipt', row.id, row.attempt.id, jobId]))
}


export function finalCupProjectionId(row: OrderedCupAttempt): string {
  return digest(JSON.stringify(['official-cup-score-v1', row.userId, row.attempt.week, row.attempt.revision,
    row.attempt.id, row.receipts.map(entry => [entry.jobId, entry.receipt.proofHash, entry.receipt.timeMicros, entry.receipt.ghostDigest])]))
}
