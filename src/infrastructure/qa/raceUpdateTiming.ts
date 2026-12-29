export const SKIPPED_UPDATE_COLUMNS = ['count', 'updateMs', 'simulationMs'] as const
const STRIDE = SKIPPED_UPDATE_COLUMNS.length

/** An update still pending at the next update did not reach Phaser POST_RENDER. */
export class RaceUpdateTiming {
  private skipped: Float64Array | undefined
  private pendingCount = 0
  private pendingUpdateMs = 0
  private pendingSimulationMs = 0
  private pending = false
  updateMs = 0
  simulationMs = 0

  constructor(private readonly capacity: number) {}

  get ready(): boolean { return this.pending }

  /** Close this interval even when its render is excluded (pause, countdown or interruption). */
  closeInterval(): boolean {
    const hadUpdate = this.pending
    this.pending = false
    return hadUpdate
  }

  reset(): void {
    this.pending = false
    this.skipped?.fill(0)
  }

  complete(updateMs: number, simulationMs: number): void {
    if (this.pending) {
      this.pendingCount++
      this.pendingUpdateMs += this.updateMs
      this.pendingSimulationMs += this.simulationMs
    } else {
      this.pendingCount = 0
      this.pendingUpdateMs = 0
      this.pendingSimulationMs = 0
    }
    this.pending = true
    this.updateMs = updateMs
    this.simulationMs = simulationMs
  }

  /** Commit only valid sampled intervals. No extra storage at uncapped cadence. */
  recordSkipped(index: number): void {
    if (!this.pendingCount) return
    this.skipped ??= new Float64Array(this.capacity * STRIDE)
    const offset = index * STRIDE
    this.skipped[offset] = this.pendingCount
    this.skipped[offset + 1] = this.pendingUpdateMs
    this.skipped[offset + 2] = this.pendingSimulationMs
  }

  skippedAt(index: number): number[] | null {
    const offset = index * STRIDE
    return this.skipped?.[offset] ? Array.from(this.skipped.subarray(offset, offset + STRIDE)) : null
  }

  skippedMs(index: number): number {
    return this.skipped?.[index * STRIDE + 1] ?? 0
  }

  summary(count: number) {
    let skippedUpdateCount = 0
    let skippedUpdateMs = 0
    let skippedSimulationMs = 0
    if (this.skipped) {
      for (let offset = 0; offset < count * STRIDE; offset += STRIDE) {
        skippedUpdateCount += this.skipped[offset] ?? 0
        skippedUpdateMs += this.skipped[offset + 1] ?? 0
        skippedSimulationMs += this.skipped[offset + 2] ?? 0
      }
    }
    return { skippedUpdateCount, skippedUpdateMs, skippedSimulationMs }
  }
}
