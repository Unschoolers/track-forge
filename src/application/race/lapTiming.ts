/** Gate times use the same cumulative fixed-step clock as replay frames. */
export class LapTiming {
  readonly splits: number[] = []
  lastLap: number | null = null
  bestLap: number | null = null
  gap: number | null = null
  trainingLapGap: number | null = null
  private lapStart = 0
  private valid = true
  private lapValid = true

  constructor(private readonly target?: readonly number[], private readonly gatesPerLap = target?.length ?? 1,
    private readonly training?: { readonly bestLap: number | null }) {
    if (training) this.bestLap = training.bestLap
  }

  recover(): void {
    this.valid = false
    this.lapValid = false
    // The last accepted checkpoint still describes a real crossing after recovery.
    if (this.training) this.trainingLapGap = null
  }

  readonly accepted: { lap: number; gate: number; time: number }[] = []

  accept(lap: number, gate: number, elapsed: number): void {
    // Retain at most the current lap's gates in an unbounded training run.
    // Training never captures replay splits.
    if (this.training) {
      if (this.accepted.at(-1)?.lap !== lap) this.accepted.length = 0
      else if (this.accepted.length >= this.gatesPerLap) this.accepted.shift()
    }
    this.accepted.push({ lap, gate, time: elapsed })
    if (!this.training) {
      if (this.valid) this.splits.push(elapsed)
      this.gap = this.compareCheckpoint(lap, gate, elapsed)
    }
    if (gate === this.gatesPerLap) this.finishLap(elapsed)
  }

  private compareCheckpoint(lap: number, gate: number, elapsed: number): number | null {
    const reference = this.target?.[lap * this.gatesPerLap + gate - 1]
    return reference !== undefined ? elapsed - reference : null
  }

  private finishLap(elapsed: number): void {
    this.lastLap = this.lapValid ? elapsed - this.lapStart : null
    if (this.training) {
      this.trainingLapGap = this.lastLap === null || this.bestLap === null ? null : this.lastLap - this.bestLap
    }
    if (this.lastLap !== null) {
      this.bestLap = this.bestLap === null ? this.lastLap : Math.min(this.bestLap, this.lastLap)
    }
    this.lapStart = elapsed
    this.lapValid = true
  }

  abandonLap(lap: number): void {
    this.recover()
    while (this.accepted.at(-1)?.lap === lap) this.accepted.pop()
    const latest = this.accepted.at(-1)
    this.gap = !this.training && latest ? this.compareCheckpoint(latest.lap, latest.gate, latest.time) : null
  }

  currentLap(elapsed: number): number | null {
    return this.lapValid ? Math.max(0, elapsed - this.lapStart) : null
  }

  complete(laps: number): readonly number[] | undefined {
    return !this.training && this.valid && this.splits.length === laps * this.gatesPerLap ? this.splits : undefined
  }
}
