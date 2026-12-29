import Phaser from 'phaser'
import type { FrameRateLimit } from '@/application/ports/storage'
import { raceRenderFrames } from '@/presentation/raceRenderFrames'
import { FramePacer } from './rendering/framePacer'

const MS_PER_SECOND = 1000
type StaticScene = 'BootScene' | 'RaceScene'

/** Keep Phaser's input, clock and scene update cadence intact. Only draw less often. */
export class FrameLimitedGame extends Phaser.Game {
  private readonly pacer = new FramePacer()
  private limit: FrameRateLimit | undefined
  private showFps = false
  private destroyRequested = false
  private staticScene: StaticScene | undefined
  private frameHeld = false
  private pendingPresentationSeconds = 0
  presentationSeconds: number | undefined

  configureRaceRendering(limit: FrameRateLimit | undefined, showFps: boolean, newScene = false, staticScene?: StaticScene): void {
    this.showFps = showFps
    if (limit === this.limit && staticScene === this.staticScene && !newScene) return
    this.limit = limit
    this.staticScene = staticScene
    this.requestRedraw()
    this.pacer.reset()
    this.pendingPresentationSeconds = 0
  }

  requestRedraw(): void {
    this.frameHeld = false
  }

  override step(time: number, delta: number): void {
    // Let Phaser own pause and deferred destruction, on the very next step.
    if (this.destroyRequested || this.isPaused) {
      this.requestRedraw()
      super.step(time, delta)
      return
    }
    this.presentationSeconds = this.nextPresentation(time)
    if (this.presentationSeconds === undefined) {
      this.updateWithoutDrawing(time, delta)
      return
    }
    this.pendingPresentationSeconds = 0
    super.step(time, delta)
    if (this.showFps) raceRenderFrames.publish(time)
  }

  private nextPresentation(time: number): number | undefined {
    // A pause can arrive while Phaser still loads the scene. Only hold a
    // frame once the intended scene is running and has had a chance to draw.
    if (this.staticScene && this.scene.isActive(this.staticScene)) {
      if (this.frameHeld && !this.renderer.snapshotState.callback) return undefined
      this.frameHeld = true
      return 0
    }
    this.frameHeld = false
    this.pendingPresentationSeconds += Math.max(0, this.loop.rawDelta / MS_PER_SECOND)
    if (this.limit !== undefined && !this.pacer.shouldRender(time, this.limit)) return undefined
    return this.pendingPresentationSeconds
  }

  private updateWithoutDrawing(time: number, delta: number): void {
    // Phaser 4.2.1 Game.step's update prefix. Do not emit render events on
    // skipped frames: countdown and texture scheduling await real submission.
    const events = Phaser.Core.Events
    this.events.emit(events.PRE_STEP, time, delta)
    this.events.emit(events.STEP, time, delta)
    this.scene.update(time, delta)
    this.events.emit(events.POST_STEP, time, delta)
    // As in Phaser 4.2.1 Game.headlessStep, release the scene queue here.
    // Normally SceneManager.render clears this flag after scene updates.
    const manager: { isProcessing: boolean } = this.scene
    manager.isProcessing = false
  }

  override destroy(removeCanvas: boolean, noReturn?: boolean): void {
    this.destroyRequested = true
    super.destroy(removeCanvas, noReturn)
  }
}
