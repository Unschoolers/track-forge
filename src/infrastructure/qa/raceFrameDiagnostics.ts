import type { BitmapWorkSample } from '@/phaser/rendering/meadowBitmapRenderer'
import { FRAME_COLUMNS, RaceFrameSamples } from './raceStallReport'
import { RaceUpdateTiming, SKIPPED_UPDATE_COLUMNS } from './raceUpdateTiming'

const MAX_FRAME_SAMPLES = 36_000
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
  private readonly timing = new RaceUpdateTiming(MAX_FRAME_SAMPLES)
  private renderStart = 0
  private count = 0
  private dropped = 0
  private readonly frames = new RaceFrameSamples(MAX_FRAME_SAMPLES)
  private previousCompletion = 0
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
  private lightingEnd = 0
  private sceneryEnd = 0
  private readonly motionTimings = new Float64Array(MAX_FRAME_SAMPLES * 3)
  private readonly motionValid = new Uint8Array(MAX_FRAME_SAMPLES)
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
  endLighting(): void { this.lightingEnd = this.now() }
  endSceneryMotion(): void { this.sceneryEnd = this.now() }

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
      this.frames.reset()
      this.previousCompletion = 0
      this.timing.reset()
      this.bitmapWork.length = 0
      this.droppedBitmapWork = 0
      this.presentationValid.fill(0)
      this.motionValid.fill(0)
      this.longTasks.length = 0
      this.droppedLongTasks = 0
      this.running = false
      this.runStart = this.now()
    }
    this.presentation = undefined
    this.lightingEnd = this.sceneryEnd = 0
    this.updateStart = this.now()
  }

  endRace(): void {
    this.running = false
    this.previous = 0
    this.previousCompletion = 0
    this.timing.closeInterval()
  }

  beginSimulation(): void { this.simulationStart = this.now() }
  endSimulation(): void { this.simulationMs = this.now() - this.simulationStart }
  endUpdate(): void { this.timing.complete(this.now() - this.updateStart, this.simulationMs) }
  beginRender(): void { if (this.timing.ready) this.renderStart = this.now() }

  afterRender(time: number, tick: number, running: boolean): void {
    if (!this.timing.closeInterval()) return
    this.running = running
    if (!running) { this.previous = 0; this.previousCompletion = 0; return }
    const completion = this.now()
    if (this.previous > 0 && time > this.previous) {
      this.count++
      if (this.frames.length < MAX_FRAME_SAMPLES) {
        const index = this.frames.length
        this.frames.append(tick, time - this.previous, this.timing.updateMs, this.timing.simulationMs, completion - this.renderStart)
        this.frames.setCompletion(this.previousCompletion, completion)
        this.timing.recordSkipped(index)
        if (this.presentation && this.presentation.length === PRESENTATION_COLUMNS.length - 5) {
          const offset = index * PRESENTATION_COLUMNS.length
          this.presentationFrames[offset] = time
          this.presentationFrames[offset + 1] = this.updateStart
          this.presentationFrames[offset + 2] = this.groundEnd - this.groundStart
          this.presentationFrames[offset + 3] = this.vehicleEnd - this.groundEnd
          this.presentationFrames[offset + 4] = this.updateStart + this.timing.updateMs - this.vehicleEnd
          this.presentationFrames.set(this.presentation, offset + 5)
          this.presentationValid[index] = 1
          this.recordMotionTiming(index)
        }
      } else this.dropped++
    }
    this.previous = time
    this.previousCompletion = completion
  }

  private recordMotionTiming(index: number): void {
    if (!this.lightingEnd || !this.sceneryEnd) return
    const offset = index * 3
    this.motionTimings[offset] = this.lightingEnd - this.vehicleEnd
    this.motionTimings[offset + 1] = this.sceneryEnd - this.lightingEnd
    this.motionTimings[offset + 2] = this.updateStart + this.timing.updateMs - this.sceneryEnd
    this.motionValid[index] = 1
  }

  private motionAt(index: number): number[] | null {
    return this.motionValid[index] ? Array.from(this.motionTimings.subarray(index * 3, index * 3 + 3)) : null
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
    for (let i = 0; i < this.frames.length; i++) {
      const row = this.frames.at(i)
      totalIntervalMs += row[1] ?? 0
      maxIntervalMs = Math.max(maxIntervalMs, row[1] ?? 0)
      maxUpdateMs = Math.max(maxUpdateMs, row[2] ?? 0)
      maxSimulationMs = Math.max(maxSimulationMs, row[3] ?? 0)
      maxRenderMs = Math.max(maxRenderMs, row[4] ?? 0)
    }
    return { recordedFrames: this.frames.length, totalIntervalMs, maxIntervalMs, maxUpdateMs, maxSimulationMs, maxRenderMs,
      ...this.timing.summary(this.frames.length) }
  }

  private presentationAt(index: number): number[] | null {
    const offset = index * PRESENTATION_COLUMNS.length
    return this.presentationValid[index] ? Array.from(this.presentationFrames.subarray(offset, offset + PRESENTATION_COLUMNS.length)) : null
  }

  private worstIntervals() {
    return this.frames.worst().map(index => {
      const [start, end] = this.frames.completion(index)
      const previous = index > 0 && this.frames.completion(index - 1)[1] === start ? this.frames.at(index - 1) : null
      return {
        frame: index + 1, values: this.frames.at(index), previous,
        skipped: this.timing.skippedAt(index),
        presentation: this.presentationAt(index), motion: this.motionAt(index),
        completionRangeMs: [start, end],
        precedingBitmapWorkMs: this.bitmapWork.reduce((total, work) =>
          work.afterFrame === index ? total + work.durationMs : total, 0),
        overlappingLongTasks: this.longTasks.filter(task => (task[0] ?? 0) < end && (task[0] ?? 0) + (task[1] ?? 0) > start),
      }
    })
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
      units: 'milliseconds',
      runStartedAtMs: this.runStart,
      columns: FRAME_COLUMNS,
      frameCount: this.count,
      droppedFrames: this.dropped,
      // Keep an exported report stable even if a rematch resets the recorder.
      frames: indices.map(index => this.frames.at(index)),
      skippedUpdateColumns: SKIPPED_UPDATE_COLUMNS,
      skippedUpdates: indices.map(index => this.timing.skippedAt(index)),
      bitmapWork: this.bitmapWork.filter((_, index) => index % bitmapStride === 0),
      droppedBitmapWork: this.droppedBitmapWork,
      presentationColumns: PRESENTATION_COLUMNS,
      presentationFrames: indices.map(index => this.presentationAt(index)),
      motionColumns: ['vehicleLightingMs', 'sceneryAndTerrainMotionMs', 'weatherMs'],
      motionFrames: indices.map(index => this.motionAt(index)),
      stutter: { ...this.frames.summary(), worstIntervals: this.worstIntervals() },
      renderer: this.renderer,
      longTaskColumns: ['startTime', 'duration'],
      longTasks: this.longTasks.slice(),
      droppedLongTasks: this.droppedLongTasks,
    }
  }
}
