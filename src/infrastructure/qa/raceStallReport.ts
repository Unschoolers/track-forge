const FRAME_STRIDE = 5
export const FRAME_COLUMNS = ['simulationTick', 'frameInterval', 'raceUpdate', 'simulation', 'renderSubmission'] as const
const SLOW_INTERVAL_MS = 12
const FRAME_BUDGET_MS = 1000 / 120
const WORST_LIMIT = 32

export class RaceFrameSamples {
  private readonly data: Float64Array
  private readonly completions: Float64Array
  length = 0

  constructor(readonly capacity: number) {
    this.data = new Float64Array(capacity * FRAME_STRIDE)
    this.completions = new Float64Array(capacity * 2)
  }

  reset(): void { this.length = 0 }

  append(tick: number, interval: number, update: number, simulation: number, submission: number): void {
    const offset = this.length * FRAME_STRIDE
    this.data[offset] = tick
    this.data[offset + 1] = interval
    this.data[offset + 2] = update
    this.data[offset + 3] = simulation
    this.data[offset + 4] = submission
    this.length++
  }

  setCompletion(previous: number, current: number): void {
    const offset = (this.length - 1) * 2
    this.completions[offset] = previous
    this.completions[offset + 1] = current
  }

  completion(index: number): [number, number] {
    return [this.completions[index * 2] ?? 0, this.completions[index * 2 + 1] ?? 0]
  }

  at(index: number): number[] {
    const offset = index * FRAME_STRIDE
    return Array.from(this.data.subarray(offset, offset + FRAME_STRIDE))
  }

  interval(index: number): number { return this.data[index * FRAME_STRIDE + 1] ?? 0 }

  summary() {
    const intervals = new Float64Array(this.length)
    let aboveBudget = 0
    let slowFrames = 0
    for (let i = 0; i < this.length; i++) {
      const interval = this.interval(i)
      intervals[i] = interval
      if (interval > FRAME_BUDGET_MS) aboveBudget++
      if (interval > SLOW_INTERVAL_MS) slowFrames++
    }
    intervals.sort()
    const percentile = (q: number) => intervals[Math.max(0, Math.ceil(q * intervals.length) - 1)] ?? 0
    return { recordedFrames: this.length, budgetMs: FRAME_BUDGET_MS, slowIntervalMs: SLOW_INTERVAL_MS,
      aboveBudget, slowFrames, p50: percentile(.5), p95: percentile(.95), p99: percentile(.99),
      p999: percentile(.999), max: intervals[intervals.length - 1] ?? 0 }
  }

  worst(): number[] {
    return Array.from({ length: this.length }, (_, i) => i)
      .filter(i => this.interval(i) > SLOW_INTERVAL_MS)
      .sort((a, b) => this.interval(b) - this.interval(a) || a - b)
      .slice(0, WORST_LIMIT)
  }
}
