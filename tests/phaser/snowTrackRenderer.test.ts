import { expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { SnowTrackRenderer } from '@/phaser/rendering/snowTrackRenderer'

const surfaces = vi.hoisted(() => [] as { paint: ReturnType<typeof vi.fn>; flush: ReturnType<typeof vi.fn> }[])
vi.mock('@/phaser/rendering/snowTrackSurface', () => ({
  SNOW_TRACK_POOL_LIMIT: 48,
  prepareSnowTrackSurfaces: vi.fn(),
  createSnowTrackSurface: (_scene: unknown, key: string) => {
    const surface = { key, paint: vi.fn(), flush: vi.fn(), fade: vi.fn(), release: vi.fn() }
    surfaces.push(surface)
    return surface
  },
}))

it.each([
  ['grass', 'grass'], ['desert', 'sand'], ['cityscape', 'rubber'], ['kids-room', 'carpet'],
] as const)('preserves offscreen rival marks on %s until the camera returns', (environment, material) => {
  surfaces.length = 0
  const camera = { width: 200, height: 200, scrollX: 0, scrollY: 0, rotation: 0, zoom: 1 }
  const images: { x: number; y: number; visible: boolean }[] = []
  const scene = {
    cameras: { main: camera },
    add: { image(x: number, y: number) {
      const image = {
        x, y, visible: true,
        setOrigin() { return this }, setDisplaySize() { return this }, setDepth() { return this },
        setVisible(visible: boolean) { this.visible = visible; return this }, destroy() {},
      }
      images.push(image)
      return image
    } },
  } as unknown as Phaser.Scene
  const geometry = {
    path: { closed: false, terrainSurface: { contours: [], materialAt: () => 'grass' } },
    ribbon: [],
  } as unknown as TrackGeometry
  const renderer = new SnowTrackRenderer(scene, geometry, 'medium', { night: false, roadCoverage: undefined, environment })
  const rival = {
    id: 'rival', x: 1000, y: 1000, angle: 0, speed: 200, slip: 40, braking: true,
    grounded: true, structureRunId: null, finishedAt: null, currentSurface: 'grass', pathIndex: 0,
  } as RaceVehicle
  renderer.render([rival], .05, camera.rotation)
  renderer.render([{ ...rival, x: 1010 }], .05, camera.rotation)
  renderer.render([{ ...rival, x: 1050 }], .1, camera.rotation)
  renderer.render([], .1, camera.rotation)
  expect(surfaces.some(surface => surface.paint.mock.calls.length && surface.flush.mock.calls.length)).toBe(true)
  expect(surfaces[0]?.paint).toHaveBeenCalledWith(expect.objectContaining({ material }))
  expect(images.length).toBeGreaterThan(0)
  expect(images.every(image => !image.visible)).toBe(true)

  camera.scrollX = camera.scrollY = 900
  renderer.render([], .1, camera.rotation)
  expect(images.some(image => image.visible)).toBe(true)
  camera.scrollX = camera.scrollY = 0
  renderer.render([], .1, camera.rotation)
  expect(images.every(image => !image.visible)).toBe(true)
  camera.scrollX = camera.scrollY = 900
  renderer.render([], .1, camera.rotation)
  expect(images.some(image => image.visible)).toBe(true)
  renderer.destroy()
})
