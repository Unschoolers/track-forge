// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRacerRigPlayback } from '@/presentation/racerMotion/layeredRigPlayback'
import { prepareLayeredRigArtwork } from '@/presentation/racerMotion/layeredRigAssets'
import { createLayeredRigPreview } from '@/presentation/racerMotion/layeredRigPreview'
import type { LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'

const preview = vi.hoisted(() => ({
  load: vi.fn(), play: vi.fn(), redraw: vi.fn(), stop: vi.fn(), tap: vi.fn(), dispose: vi.fn(),
}))
vi.mock('@/presentation/racerMotion/layeredRigPreview', () => ({ createLayeredRigPreview: vi.fn(() => preview) }))
vi.mock('@/presentation/racerMotion/layeredRigAssets', () => ({ prepareLayeredRigArtwork: vi.fn(async () => new Map()) }))

const pkg: LayeredRigPackage = {
  manifest: {
    format: 'wheeligans-wheelrig', version: 1,
    source: { key: 'src/assets/test.png', width: 100, height: 100, sha256: 'a'.repeat(64), image: 'original.png' },
    layers: [],
  },
  files: [],
}
const artwork = { key: pkg.manifest.source.key, url: '/assets/test.png' }

let canvas: HTMLCanvasElement, controller: AbortController, hidden: boolean
const onError = vi.fn()
function open() {
  return createRacerRigPlayback(canvas, pkg, artwork, { signal: controller.signal, onError })
}
function setHidden(value: boolean) {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.clearAllMocks()
  canvas = document.createElement('canvas')
  controller = new AbortController()
  hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
})
afterEach(() => {
  controller.abort()
  vi.restoreAllMocks()
})

it('loads a first frame before playing and releases on navigation abort', async () => {
  const playback = await open()
  expect(preview.load).toHaveBeenCalledWith(pkg.manifest, expect.any(Map))
  expect(preview.load.mock.invocationCallOrder[0]).toBeLessThan(preview.play.mock.invocationCallOrder[0] ?? 0)
  playback.tap()
  expect(preview.tap).toHaveBeenCalledOnce()
  controller.abort()
  setHidden(false)
  playback.tap()
  playback.dispose()
  expect(preview.dispose).toHaveBeenCalledOnce()
  expect(preview.play).toHaveBeenCalledOnce()
  expect(preview.tap).toHaveBeenCalledOnce()
})

it('does no animation while paused for placement or while the tab is hidden', async () => {
  hidden = true
  const playback = await open()
  expect(preview.load).toHaveBeenCalledOnce()
  expect(preview.play).not.toHaveBeenCalled()
  playback.tap()
  expect(preview.tap).not.toHaveBeenCalled()

  setHidden(false)
  expect(preview.play).toHaveBeenCalledOnce()
  playback.setPaused(true)
  expect(preview.stop).toHaveBeenCalledOnce()
  setHidden(false)
  expect(preview.play).toHaveBeenCalledOnce()
  playback.tap()
  expect(preview.tap).not.toHaveBeenCalled()

  setHidden(true)
  playback.setPaused(false)
  expect(preview.play).toHaveBeenCalledOnce()
  setHidden(false)
  expect(preview.play).toHaveBeenCalledTimes(2)
  playback.tap()
  expect(preview.tap).toHaveBeenCalledOnce()
})

it('does not create a graphics context if an artwork download finishes after leaving Home', async () => {
  vi.mocked(prepareLayeredRigArtwork).mockImplementationOnce(async () => {
    controller.abort()
    return new Map()
  })
  await expect(open()).rejects.toThrow()
  expect(createLayeredRigPreview).not.toHaveBeenCalled()
})

it('rejects a failed first frame and releases allocated resources', async () => {
  const error = new Error('unsupported WebGL')
  preview.load.mockImplementationOnce(() => { throw error })
  await expect(open()).rejects.toBe(error)
  expect(preview.dispose).toHaveBeenCalledOnce()
  expect(preview.play).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
})

it('notifies the static fallback once when WebGL context is lost', async () => {
  const playback = await open()
  canvas.dispatchEvent(new Event('webglcontextlost'))
  canvas.dispatchEvent(new Event('webglcontextlost'))
  playback.tap()
  setHidden(false)
  expect(preview.dispose).toHaveBeenCalledOnce()
  expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error))
  expect(preview.tap).not.toHaveBeenCalled()
  expect(preview.play).toHaveBeenCalledOnce()
})

it('draws the initial mesh under the title without starting the idle loop until entry', async () => {
  const playback = await createRacerRigPlayback(canvas, pkg, artwork, {
    signal: controller.signal, onError, initiallyPaused: true,
  })
  expect(preview.load).toHaveBeenCalledOnce()
  setHidden(true)
  setHidden(false)
  playback.tap()
  expect(preview.play).not.toHaveBeenCalled()
  expect(preview.tap).not.toHaveBeenCalled()
  playback.setPaused(false)
  expect(preview.play).toHaveBeenCalledOnce()
  expect(preview.load).toHaveBeenCalledOnce()
})


it('presents one fresh frame while paused and reports a failed presentation without restarting playback', async () => {
  const playback = await createRacerRigPlayback(canvas, pkg, artwork, {
    signal: controller.signal, onError, initiallyPaused: true,
  })
  expect(playback.present()).toBe(true)
  expect(preview.redraw).toHaveBeenCalledOnce()
  expect(preview.play).not.toHaveBeenCalled()
  const error = new Error('WebGL draw failed after attachment')
  preview.redraw.mockImplementationOnce(() => { throw error })
  expect(playback.present()).toBe(false)
  expect(onError).toHaveBeenCalledExactlyOnceWith(error)
  expect(preview.dispose).toHaveBeenCalledOnce()
  expect(playback.present()).toBe(false)
  expect(preview.redraw).toHaveBeenCalledTimes(2)
})
