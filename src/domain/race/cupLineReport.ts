import type { LineQuality } from './lineQuality.js'

/** Advisory search evidence. A publication certificate is always separate. */
export interface CupLineReport {
  readonly completed: number
  readonly budget: number
  readonly best: number | null
  readonly quality: LineQuality
  readonly convergence: {
    readonly lastGainAttempt: number | null
    readonly recentGain: number | null
    readonly recentAttempts: number
  }
}

export interface CupLineStatus {
  readonly status: 'queued' | 'running' | 'failed' | 'complete'
  readonly progress?: CupLineReport
}
