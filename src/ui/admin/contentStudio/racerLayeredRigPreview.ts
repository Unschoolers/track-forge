import type { LayeredRigManifest } from '@/presentation/racerMotion/layeredRigFormat'
import { createLayeredRigMotion, LAYERED_RIG_REACTION_MS } from '@/presentation/racerMotion/layeredRigMotion'
import { createLayeredRacerRigRenderer } from './racerRigRenderer.js'

const MAX_PREVIEW_EDGE = 720
const MS_PER_SECOND = 1000
const PREVIEW_FPS = 30
const PREVIEW_FRAME_MS = MS_PER_SECOND / PREVIEW_FPS

function sizeCanvas(canvas: HTMLCanvasElement, source: LayeredRigManifest['source']) {
  const scale = Math.min(1, MAX_PREVIEW_EDGE / Math.max(source.width, source.height))
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
}

function loadRig(canvas: HTMLCanvasElement, manifest: LayeredRigManifest, images: ReadonlyMap<string, HTMLImageElement>) {
  sizeCanvas(canvas, manifest.source)
  const motion = createLayeredRigMotion(manifest)
  const renderer = createLayeredRacerRigRenderer(canvas, motion.meshes, images)
  try {
    motion.rest()
    renderer.draw()
    return { motion, renderer }
  } catch (error) {
    renderer.dispose()
    throw error
  }
}

export function createLayeredRigPreview(canvas: HTMLCanvasElement, onError: (error: unknown) => void) {
  let motion: ReturnType<typeof createLayeredRigMotion> | undefined
  let renderer: ReturnType<typeof createLayeredRacerRigRenderer> | undefined
  let isolated: string | undefined
  let frameId: number | undefined
  let started: number | undefined
  let tapAt: number | undefined
  let lastFrame = 0

  function cancel() {
    if (frameId !== undefined) cancelAnimationFrame(frameId)
    frameId = undefined
    started = undefined
    tapAt = undefined
  }

  function dispose() {
    cancel()
    renderer?.dispose()
    renderer = undefined
    motion = undefined
    isolated = undefined
  }

  function draw(now: number) {
    if (!motion || !renderer) return
    if (started === undefined) motion.rest()
    else motion.sample(Math.max(0, now - started), tapAt)
    renderer.draw(isolated)
  }

  function tick(now: number) {
    frameId = undefined
    if (started === undefined) return
    try {
      if (now - lastFrame >= PREVIEW_FRAME_MS) {
        draw(now)
        lastFrame = now - (now - lastFrame) % PREVIEW_FRAME_MS
      }
      frameId = requestAnimationFrame(tick)
    } catch (error) {
      dispose()
      onError(error)
    }
  }

  function play() {
    if (!motion || !renderer || started !== undefined) return
    started = performance.now()
    lastFrame = started - PREVIEW_FRAME_MS
    frameId = requestAnimationFrame(tick)
  }

  return {
    load(manifest: LayeredRigManifest, images: ReadonlyMap<string, HTMLImageElement>) {
      dispose()
      const loaded = loadRig(canvas, manifest, images)
      motion = loaded.motion
      renderer = loaded.renderer
    },
    update(manifest: LayeredRigManifest) {
      if (!renderer) throw new Error('Load layered rig artwork before editing its mesh.')
      const next = createLayeredRigMotion(manifest)
      renderer.setMeshes(next.meshes)
      motion = next
      draw(performance.now())
    },
    isolate(id: string | undefined) {
      isolated = id
      draw(performance.now())
    },
    play,
    stop() {
      cancel()
      draw(performance.now())
    },
    tap() {
      play()
      if (started === undefined) return
      const elapsed = performance.now() - started
      if (tapAt !== undefined && elapsed - tapAt < LAYERED_RIG_REACTION_MS) return
      tapAt = elapsed
    },
    dispose,
  }
}
