/** Gate times use the same cumulative fixed-step clock as replay frames. */
function fastestFlyingLap(times: readonly number[], gates: number) {
  let offset = 0
  let start = 0
  let end = times[gates - 1] ?? 0
  for (let i = gates; i < times.length; i += gates) {
    const from = times[i - 1]
    const to = times[i + gates - 1]
    if (from === undefined || to === undefined) continue
    if (i === gates || to - from < end - start) {
      offset = i
      start = from
      end = to
    }
  }
  return { start, end, offset }
}

export class LapTiming {
  readonly splits: number[] = []
  lastLap: number | null = null
  bestLap: number | null = null
  gap: number | null = null
  trainingLapGap: number | null = null
  private readonly repeat?: ReturnType<typeof fastestFlyingLap>
  private repeating = false
  private lapStart = 0
  private valid = true
  private lapValid = true

  constructor(private readonly target?: readonly number[], private readonly gatesPerLap = target?.length ?? 1,
    private readonly training?: { readonly bestLap: number | null }) {
    if (training) this.bestLap = training.bestLap
    if (training && target && gatesPerLap > 0) this.repeat = fastestFlyingLap(target, gatesPerLap)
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
    if (!this.training && this.valid) this.splits.push(elapsed)
    this.gap = this.compareCheckpoint(lap, gate, elapsed)
    if (gate === this.gatesPerLap) {
      this.finishLap(elapsed)
      if (this.repeat && this.target) this.repeating = (lap + 1) * this.gatesPerLap >= this.target.length
    }
  }

  playbackTime(elapsed: number): number {
    if (!this.repeating || !this.repeat) return elapsed
    return Math.min(this.repeat.end, this.repeat.start + (elapsed - this.lapStart))
  }

  private compareCheckpoint(lap: number, gate: number, elapsed: number): number | null {
    if (this.repeating && this.repeat) {
      const split = this.target?.[this.repeat.offset + gate - 1]
      return split === undefined ? null : elapsed - this.lapStart - (split - this.repeat.start)
    }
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
