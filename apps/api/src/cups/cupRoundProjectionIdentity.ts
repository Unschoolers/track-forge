import { digest } from '../tracks/trackBackup.js'
import type { OrderedCupAttempt } from './cupOrderedAttempt.js'

export function cupRoundProjectionId(row: OrderedCupAttempt, jobId: string): string {
  return digest(JSON.stringify(['official-cup-round-receipt', row.id, row.attempt.id, jobId]))
}


function projectionVersion({ calibration, timing }: OrderedCupAttempt['attempt']) {
  if (timing === 'microseconds') return 'official-cup-microsecond-score-v1'
  if (!calibration) return 'official-cup-score-v1'
  return 'rounds' in calibration ? 'official-cup-lineup-score-v2' : 'official-cup-mixed-score-v1'
}

export function finalCupProjectionId(row: OrderedCupAttempt): string {
  const version = projectionVersion(row.attempt)
  return digest(JSON.stringify([version, row.userId, row.attempt.week, row.attempt.revision,
    row.attempt.id, row.receipts.map(({ jobId, receipt }) => [jobId, receipt.proofHash, receipt.timeMicros, receipt.ghostDigest,
      ...(receipt.driftPoints === undefined ? [] : [receipt.driftPoints])])]))
}
