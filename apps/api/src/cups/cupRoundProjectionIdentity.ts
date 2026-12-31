import { digest } from '../tracks/trackBackup.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'

export function cupRoundProjectionId(row: OrderedCupAttempt, jobId: string): string {
  return digest(JSON.stringify(['official-cup-round-receipt', row.id, row.attempt.id, jobId]))
}


export function finalCupProjectionId(row: OrderedCupAttempt): string {
  const version = row.attempt.calibration ? 'official-cup-mixed-score-v1' : 'official-cup-score-v1'
  return digest(JSON.stringify([version, row.userId, row.attempt.week, row.attempt.revision,
    row.attempt.id, row.receipts.map(({ jobId, receipt }) => [jobId, receipt.proofHash, receipt.timeMicros, receipt.ghostDigest,
      ...(receipt.driftPoints === undefined ? [] : [receipt.driftPoints])])]))
}
