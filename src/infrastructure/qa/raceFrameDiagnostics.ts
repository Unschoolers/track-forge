import type { BitmapWorkSample } from '@/phaser/rendering/meadowBitmapRenderer'

const MAX_FRAME_SAMPLES = 36_000
const FRAME_BUDGETS_MS = [1000 / 60, 1000 / 30, 50] as const

function timingDistribution(values: number[]) {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  const percentile = (p: number) => values[Math.ceil(values.length * p) - 1] ?? null
  return { p50: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: values[values.length - 1] ?? null }
}
const PRESENTATION_COLUMNS = [
  'frameTime', 'updateStart', 'groundAndCullingMs', 'vehiclesAndEffectsMs', 'lightingMs',
  'cameraX', 'cameraY', 'cameraZoom', 'cameraRotation',
  'hillBatches', 'hillPrimitives', 'waterBatches', 'waterPrimitives',
  'bridgeBatches', 'bridgePrimitives', 'lampBatches',
  'roadTilesNeeded', 'roadTilesVisible', 'roadTilesResident',
  'terrainTilesNeeded', 'terrainTilesVisible', 'terrainTilesResident',
  'bridgeApproachTilesNeeded', 'bridgeApproachTilesVisible', 'bridgeApproachTilesResident',
  'bridgeDeckTilesNeeded', 'bridgeDeckTilesVisible', 'bridgeDeckTilesResident',
] as const

/** Bounded frame timing samples for the most recent race. Durations are CPU
 * timings; render submission does not measure GPU completion. */
export class RaceFrameDiagnostics {
  private runId: number | undefined
  private previous = 0
  private updateStart = 0
  private simulationStart = 0
  private simulationMs = 0
  private updateMs = 0
  private renderStart = 0
  private ready = false
  private count = 0
  private dropped = 0
  private readonly frames: number[][] = []
  private readonly bitmapWork: (BitmapWorkSample & { readonly afterFrame: number })[] = []
  private droppedBitmapWork = 0
  // Fixed numeric storage avoids retaining a second JS array per frame.
  // Materialize JSON rows only when exporting the replay.
  private readonly presentationFrames = new Float64Array(MAX_FRAME_SAMPLES * PRESENTATION_COLUMNS.length)
  private readonly presentationValid = new Uint8Array(MAX_FRAME_SAMPLES)
  private presentation: readonly number[] | undefined
  private groundStart = 0
  private groundEnd = 0
  private vehicleEnd = 0
  private runStart = 0
  private running = false
  private readonly longTasks: number[][] = []
  private droppedLongTasks = 0
  private renderer: { type: string; width: number; height: number; cssWidth?: number; cssHeight?: number; devicePixelRatio?: number } | null = null

  setRenderer(type: string, width: number, height: number,
    display?: { cssWidth: number; cssHeight: number; devicePixelRatio: number }): void {
    this.renderer = { type, width, height, ...display }
  }

  beginGround(): void { this.groundStart = this.now() }
  endGround(): void { this.groundEnd = this.now() }
  endVehicles(): void { this.vehicleEnd = this.now() }

  recordPresentation(values: readonly number[]): void {
    this.presentation = values
  }

  recordLongTask(startTime: number, duration: number): void {
    if (!this.running || startTime < this.runStart) return
    if (this.longTasks.length >= 2048) { this.droppedLongTasks++; return }
    this.longTasks.push([startTime, duration])
  }

  constructor(private readonly now: () => number = () => performance.now()) {}

  beginUpdate(runId: number): void {
    if (this.runId !== runId) {
      this.runId = runId
      this.previous = 0
      this.count = 0
      this.dropped = 0
      this.frames.length = 0
      this.bitmapWork.length = 0
      this.droppedBitmapWork = 0
      this.presentationValid.fill(0)
      this.longTasks.length = 0
      this.droppedLongTasks = 0
      this.running = false
      this.runStart = this.now()
    }
    this.presentation = undefined
    this.updateStart = this.now()
  }

  endRace(): void {
    this.running = false
    this.previous = 0
    this.ready = false
  }

  beginSimulation(): void { this.simulationStart = this.now() }
  endSimulation(): void { this.simulationMs = this.now() - this.simulationStart }
  endUpdate(): void { this.updateMs = this.now() - this.updateStart; this.ready = true }
  beginRender(): void { if (this.ready) this.renderStart = this.now() }

  afterRender(time: number, tick: number, running: boolean): void {
    if (!this.ready) return
    this.ready = false
    this.running = running
    if (!running) { this.previous = 0; return }
    if (this.previous > 0 && time > this.previous) {
      this.count++
      if (this.frames.length < MAX_FRAME_SAMPLES) {
        const index = this.frames.length
        this.frames.push([tick, time - this.previous, this.updateMs, this.simulationMs, this.now() - this.renderStart])
        if (this.presentation && this.presentation.length === PRESENTATION_COLUMNS.length - 5) {
          const offset = index * PRESENTATION_COLUMNS.length
          this.presentationFrames[offset] = time
          this.presentationFrames[offset + 1] = this.updateStart
          this.presentationFrames[offset + 2] = this.groundEnd - this.groundStart
          this.presentationFrames[offset + 3] = this.vehicleEnd - this.groundEnd
          this.presentationFrames[offset + 4] = this.updateStart + this.updateMs - this.vehicleEnd
          this.presentationFrames.set(this.presentation, offset + 5)
          this.presentationValid[index] = 1
        }
      } else this.dropped++
    }
    this.previous = time
  }

  /** POST_RENDER texture work runs after the frame sample; its cost belongs
   * to the interval leading into the next sample, not the current one. */
  recordBitmapWork(sample: BitmapWorkSample): void {
    if (this.runId === undefined || this.previous <= 0) return
    if (this.bitmapWork.length >= 36000) { this.droppedBitmapWork++; return }
    this.bitmapWork.push({ ...sample, afterFrame: this.count })
  }

  private frameSummary() {
    let totalIntervalMs = 0
    let maxIntervalMs = 0
    let maxUpdateMs = 0
    let maxSimulationMs = 0
    let maxRenderMs = 0
    for (const row of this.frames) {
      totalIntervalMs += row[1] ?? 0
      maxIntervalMs = Math.max(maxIntervalMs, row[1] ?? 0)
      maxUpdateMs = Math.max(maxUpdateMs, row[2] ?? 0)
      maxSimulationMs = Math.max(maxSimulationMs, row[3] ?? 0)
      maxRenderMs = Math.max(maxRenderMs, row[4] ?? 0)
    }
    return { recordedFrames: this.frames.length, totalIntervalMs, maxIntervalMs, maxUpdateMs, maxSimulationMs, maxRenderMs }
  }

  /** Compute from all retained frames before report sampling, never per frame. */
  private timingSummary() {
    const interval = this.frames.map(row => row[1] ?? 0)
    return {
      retainedFrames: this.frames.length,
      droppedFrames: this.dropped,
      interval: timingDistribution([...interval]),
      update: timingDistribution(this.frames.map(row => row[2] ?? 0)),
      simulation: timingDistribution(this.frames.map(row => row[3] ?? 0)),
      renderSubmission: timingDistribution(this.frames.map(row => row[4] ?? 0)),
      overBudget: FRAME_BUDGETS_MS.map(budgetMs => ({ budgetMs, count: interval.filter(value => value > budgetMs).length })),
    }
  }

  report(runId: number | undefined, sampleLimit = MAX_FRAME_SAMPLES) {
    if (this.runId === undefined || this.runId !== runId) return null
    if (!Number.isSafeInteger(sampleLimit) || sampleLimit < 1) throw new RangeError('Invalid frame diagnostic sample limit.')
    const stride = Math.max(1, Math.ceil(this.frames.length / sampleLimit))
    const bitmapStride = Math.max(1, Math.ceil(this.bitmapWork.length / sampleLimit))
    const indices = Array.from({ length: Math.ceil(this.frames.length / stride) }, (_, i) => i * stride)
    return {
      version: 1,
      sampleStride: stride,
      bitmapSampleStride: bitmapStride,
      ...(stride > 1 ? { frameSummary: this.frameSummary() } : {}),
      timingSummary: this.timingSummary(),
      units: 'milliseconds',
      runStartedAtMs: this.runStart,
      columns: ['simulationTick', 'frameInterval', 'raceUpdate', 'simulation', 'renderSubmission'],
      frameCount: this.count,
      droppedFrames: this.dropped,
      // Keep an exported report stable even if a rematch resets the recorder.
      frames: indices.map(index => this.frames[index]),
      bitmapWork: this.bitmapWork.filter((_, index) => index % bitmapStride === 0),
      droppedBitmapWork: this.droppedBitmapWork,
      presentationColumns: PRESENTATION_COLUMNS,
      presentationFrames: indices.map(index => {
        const offset = index * PRESENTATION_COLUMNS.length
        return this.presentationValid[index] ? Array.from(this.presentationFrames.subarray(offset, offset + PRESENTATION_COLUMNS.length)) : null
      }),
      renderer: this.renderer,
      longTaskColumns: ['startTime', 'duration'],
      longTasks: this.longTasks.slice(),
      droppedLongTasks: this.droppedLongTasks,
    }
  }
}
