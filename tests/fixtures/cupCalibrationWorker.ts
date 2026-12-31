import { afterEach, beforeEach, vi } from 'vitest'
import type { RaceLineJob } from '@/application/calibration/checkRaceLines'
import { emptyLineQuality } from '@/domain/race/lineQuality'
import { LINEUP_CUP_SCORING } from '@/domain/race/mixedCup'

export const RACE_FILE_INPUT = 'input[type=file][accept*=".trackforge"]'

function time(index: number) { return 12_000_000 + index * 1_000_000 }

export function raceLineup(length: number) {
  return {
    scoring: LINEUP_CUP_SCORING,
    roundSettings: Array.from({ length }, () => ({ laps: 1, lighting: 'day', weather: 'clear' })),
    calibration: { rounds: Array.from({ length }, (_, index) => ({ kind: 'race', raceMicros: time(index) })) },
  }
}

class RaceWorker extends EventTarget {
  terminate = vi.fn()
  postMessage(job: RaceLineJob) {
    if (job.mixed?.driftSeconds !== null) throw new Error('Expected a scored Race round.')
    const timeMicros = time(job.index)
    const report = { completed: 1, budget: 1, best: timeMicros, quality: { ...emptyLineQuality(), attempts: 1, finishes: 1 },
      convergence: { lastGainAttempt: 1, recentGain: null, recentAttempts: 1 } }
    const best = { timeMicros, inputs: [{ steering: 0, throttle: 1, braking: false }] }
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: { kind: 'done', report, best } })))
  }
}

export function useRaceCalibrationWorker() {
  beforeEach(() => { vi.stubGlobal('Worker', RaceWorker) })
  afterEach(() => { vi.unstubAllGlobals() })
}
