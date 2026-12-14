import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { setHiddenIfChanged, setTextIfChanged } from './raceHudDom'

export function createRaceHudFps(fps: HTMLElement, showFps: () => boolean) {
  let fpsAnimationFrame: number | undefined
  let fpsWindowStartedAt: number | undefined
  let fpsFrames = 0
  let fpsActive = false
  const stopFpsSampling = (): void => {
    if (fpsAnimationFrame !== undefined) window.cancelAnimationFrame(fpsAnimationFrame)
    fpsAnimationFrame = undefined
    fpsWindowStartedAt = undefined
    fpsFrames = 0
  }
  const sampleFps = (frameTime: number): void => {
    fpsAnimationFrame = undefined
    if (!fpsActive) return
    if (fpsWindowStartedAt === undefined) fpsWindowStartedAt = frameTime
    else {
      fpsFrames += 1
      const elapsed = frameTime - fpsWindowStartedAt
      if (elapsed >= 1000) {
        setTextIfChanged(fps, `${Math.round(fpsFrames * 1000 / elapsed)} FPS`)
        fpsWindowStartedAt = frameTime
        fpsFrames = 0
      }
    }
    fpsAnimationFrame = window.requestAnimationFrame(sampleFps)
  }
  const updateFpsSampling = (phase: RaceSessionSnapshot['telemetry']['phase'], paused: boolean): void => {
    const shouldSampleFps = showFps() && phase === 'running' && !paused && !document.hidden
    setHiddenIfChanged(fps, !shouldSampleFps)
    if (shouldSampleFps !== fpsActive) {
      fpsActive = shouldSampleFps
      stopFpsSampling()
      if (fpsActive) {
        setTextIfChanged(fps, '… FPS')
        fpsAnimationFrame = window.requestAnimationFrame(sampleFps)
      }
    }
  }
  return { update: updateFpsSampling, destroy() { fpsActive = false; stopFpsSampling() } }
}
