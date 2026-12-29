import { raceRenderFrames } from '@/presentation/raceRenderFrames'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { setHiddenIfChanged, setTextIfChanged } from './raceHudDom'

const SAMPLE_WINDOW_MS = 1000

export function createRaceHudFps(fps: HTMLElement, showFps: () => boolean) {
  let unsubscribe: (() => void) | undefined
  let fpsWindowStartedAt: number | undefined
  let fpsFrames = 0
  let fpsActive = false
  const stopFpsSampling = (): void => {
    unsubscribe?.()
    unsubscribe = undefined
    fpsWindowStartedAt = undefined
    fpsFrames = 0
  }
  const sampleFps = (frameTime: number): void => {
    if (!fpsActive) return
    if (fpsWindowStartedAt === undefined) fpsWindowStartedAt = frameTime
    else {
      fpsFrames += 1
      const elapsed = frameTime - fpsWindowStartedAt
      if (elapsed >= SAMPLE_WINDOW_MS) {
        setTextIfChanged(fps, `${Math.round(fpsFrames * SAMPLE_WINDOW_MS / elapsed)} FPS`)
        fpsWindowStartedAt = frameTime
        fpsFrames = 0
      }
    }
  }
  const updateFpsSampling = (phase: RaceSessionSnapshot['telemetry']['phase'], paused: boolean): void => {
    const shouldSampleFps = showFps() && phase === 'running' && !paused && !document.hidden
    setHiddenIfChanged(fps, !shouldSampleFps)
    if (shouldSampleFps !== fpsActive) {
      fpsActive = shouldSampleFps
      stopFpsSampling()
      if (fpsActive) {
        setTextIfChanged(fps, '… FPS')
        unsubscribe = raceRenderFrames.subscribe(sampleFps)
      }
    }
  }
  return { update: updateFpsSampling, destroy() { fpsActive = false; stopFpsSampling() } }
}
