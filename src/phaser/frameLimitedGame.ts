import Phaser from 'phaser'
import type { FrameRateLimit } from '@/application/ports/storage'
import { raceRenderFrames } from '@/presentation/raceRenderFrames'
import { FramePacer } from './rendering/framePacer'

const MS_PER_SECOND = 1000

/** Keep Phaser's input, clock and scene update cadence intact. Only draw less often. */
export class FrameLimitedGame extends Phaser.Game {
  private readonly pacer = new FramePacer()
  private limit: FrameRateLimit | undefined
  private showFps = false
  private destroyRequested = false
  private pendingPresentationSeconds = 0
  presentationSeconds: number | undefined

  configureRaceRendering(limit: FrameRateLimit | undefined, showFps: boolean, newScene = false): void {
    this.showFps = showFps
    if (limit === this.limit && !newScene) return
    this.limit = limit
    this.pacer.reset()
    this.pendingPresentationSeconds = 0
  }

  override step(time: number, delta: number): void {
    // Let Phaser own pause and deferred destruction, on the very next step.
    if (this.destroyRequested || this.isPaused || this.limit === undefined) {
      this.presentationSeconds = Math.max(0, this.loop.rawDelta / MS_PER_SECOND)
      super.step(time, delta)
      return
    }
    this.pendingPresentationSeconds += Math.max(0, this.loop.rawDelta / MS_PER_SECOND)
    this.presentationSeconds = this.pacer.shouldRender(time, this.limit) ? this.pendingPresentationSeconds : undefined
    if (this.presentationSeconds === undefined) {
      this.updateWithoutDrawing(time, delta)
      return
    }
    this.pendingPresentationSeconds = 0
    super.step(time, delta)
    if (this.showFps) raceRenderFrames.publish(time)
  }

  private updateWithoutDrawing(time: number, delta: number): void {
    // Phaser 4.2.1 Game.step's update prefix. Do not emit render events on
    // skipped frames: countdown and texture scheduling await real submission.
    const events = Phaser.Core.Events
    this.events.emit(events.PRE_STEP, time, delta)
    this.events.emit(events.STEP, time, delta)
    this.scene.update(time, delta)
    this.events.emit(events.POST_STEP, time, delta)
  }

  override destroy(removeCanvas: boolean, noReturn?: boolean): void {
    this.destroyRequested = true
    super.destroy(removeCanvas, noReturn)
  }
}
