import { createRacerMotion } from '@/presentation/racerMotion/player'
import type { RigProfile } from '@/presentation/racerMotion/rigEditing'
import { createRacerRigRenderer } from './racerRigRenderer'

const frameInterval = 1000 / 30
const resolution = 720

function applyIntensity(positions: Float32Array, uv: Float32Array, intensity: number) {
  if (intensity === 1) return
  for (let i = 0; i < positions.length; i++) {
    const base = uv[i] ?? 0
    positions[i] = base + ((positions[i] ?? base) - base) * intensity
  }
}

export function createRigPreview(canvas: HTMLCanvasElement, image: HTMLImageElement, onError: (error: unknown) => void) {
  let renderer: ReturnType<typeof createRacerRigRenderer> | undefined
  let player: ReturnType<typeof createRacerMotion> | undefined
  let frame = 0, start = 0, previous = -Infinity, intensity = 1
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    player = undefined
    renderer?.dispose()
    renderer = undefined
  }
  function draw(now: number) {
    if (!player || !renderer) return
    try {
      if (now - previous >= frameInterval - 1) {
        previous = now
        const positions = player.sample(Math.max(0, now - start))
        applyIntensity(positions, player.uv, intensity)
        renderer.draw(positions)
      }
      frame = requestAnimationFrame(draw)
    } catch (error) { stop(); onError(error) }
  }
  function play(profile: RigProfile) {
    stop()
    const scale = Math.min(1, resolution / Math.max(image.naturalWidth, image.naturalHeight, 1))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    try {
      renderer = createRacerRigRenderer(canvas, image)
      player = createRacerMotion(profile.rig)
      renderer.setMesh(player.uv, player.indices)
      intensity = profile.intensity
      start = performance.now()
      previous = -Infinity
      frame = requestAnimationFrame(draw)
    } catch (error) {
      stop()
      throw error
    }
  }
  return { play, stop, tap: () => player?.tap(Math.max(0, performance.now() - start)),
    intensity: (value: number) => { intensity = value } }
}
