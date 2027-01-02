// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LayeredRigLayer, LayeredRigManifest } from '@/presentation/racerMotion/layeredRigFormat'
import { createLayeredRigMotion, type LayeredRigMeshFrame, LAYERED_RIG_REACTION_MS } from '@/presentation/racerMotion/layeredRigMotion'
import { createLayeredRigPreview } from '@/presentation/racerMotion/layeredRigPreview'
import { createLayeredRacerRigRenderer } from '@/presentation/racerMotion/racerRigRenderer'

const renderer = vi.hoisted(() => ({ draw: vi.fn(), dispose: vi.fn(), setMeshes: vi.fn() }))
vi.mock('@/presentation/racerMotion/racerRigRenderer', () => ({ createLayeredRacerRigRenderer: vi.fn(() => renderer) }))

const base: LayeredRigLayer = {
  id: 'base', image: 'layers/base.png', parent: null, x: 0, y: 0, width: 1000, height: 2000,
  pivot: { x: 500, y: 1000 }, joints: [],
  mesh: { vertices: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]] },
  animation: { idleDegrees: 2, tapDegrees: 8 },
}
const manifest: LayeredRigManifest = {
  format: 'wheeligans-wheelrig', version: 1,
  source: { key: 'src/assets/test.png', sha256: '0'.repeat(64), image: 'original.png', width: 1000, height: 2000 },
  layers: [base, { ...base, id: 'head', image: 'layers/head.png', parent: 'base' }],
}

let time: number, callback: FrameRequestCallback | undefined, meshes: readonly LayeredRigMeshFrame[]
let cancel: ReturnType<typeof vi.fn>
let preview: ReturnType<typeof createLayeredRigPreview>, canvas: HTMLCanvasElement
const onError = vi.fn()
function tick(now: number) {
  const next = callback
  if (!next) throw new Error('Animation frame was not requested.')
  callback = undefined
  time = now
  next(now)
}
function poses() { return meshes.map(frame => frame.positions.slice()) }

beforeEach(() => {
  vi.clearAllMocks()
  time = 0
  vi.spyOn(performance, 'now').mockImplementation(() => time)
  cancel = vi.fn(() => { callback = undefined })
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => { callback = next; return 1 })
  vi.stubGlobal('cancelAnimationFrame', cancel)
  vi.mocked(createLayeredRacerRigRenderer).mockImplementation((_canvas, frames) => { meshes = frames; return renderer })
  canvas = document.createElement('canvas')
  preview = createLayeredRigPreview(canvas, onError)
  preview.load(manifest, new Map())
})
afterEach(() => { preview.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('uses a capped portrait canvas, a single renderer, and at most 30fps draws', () => {
  expect(canvas.width).toBe(360)
  expect(canvas.height).toBe(720)
  expect(renderer.draw).toHaveBeenCalledOnce()
  expect(callback).toBeUndefined()
  preview.play()
  for (let frame = 1; frame <= 120; frame++) tick(frame * 1000 / 120)
  expect(renderer.draw.mock.calls.length).toBeGreaterThanOrEqual(29)
  expect(renderer.draw.mock.calls.length).toBeLessThanOrEqual(32)
  expect(createLayeredRacerRigRenderer).toHaveBeenCalledOnce()
  preview.stop()
  expect(cancel).toHaveBeenCalled()
  expect(callback).toBeUndefined()
})

it('plays a tap overlay, ignores overlapping taps, then returns to the original idle phase', () => {
  const idle = createLayeredRigMotion(manifest)
  preview.play()
  tick(600)
  expect(poses()).toEqual(idle.sample(time).map(frame => frame.positions))
  preview.tap()
  tick(800)
  expect(poses()).not.toEqual(idle.sample(time).map(frame => frame.positions))
  preview.tap()
  tick(600 + LAYERED_RIG_REACTION_MS + 100)
  expect(poses()).toEqual(idle.sample(time).map(frame => frame.positions))
})

it('releases resources and ends the frame loop on a rendering error', () => {
  const error = new Error('WebGL context lost')
  preview.play()
  renderer.draw.mockImplementationOnce(() => { throw error })
  tick(100)
  expect(renderer.dispose).toHaveBeenCalledOnce()
  expect(onError).toHaveBeenCalledWith(error)
  expect(callback).toBeUndefined()
})


it('redraws a prepared resting frame on demand without allocating or starting an animation', () => {
  const resting = poses()
  preview.redraw()
  expect(renderer.draw).toHaveBeenCalledTimes(2)
  expect(poses()).toEqual(resting)
  expect(createLayeredRacerRigRenderer).toHaveBeenCalledOnce()
  expect(callback).toBeUndefined()
})
