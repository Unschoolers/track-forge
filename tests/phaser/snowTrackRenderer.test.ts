import { expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry, type TrackGeometry } from '@/domain/track/trackGeometry'
import { SnowTrackRenderer } from '@/phaser/rendering/snowTrackRenderer'
import { ROAD_MARKINGS_DEPTH } from '@/phaser/rendering/meadowBitmapRenderer'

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

function fixture(environment: TrackEnvironmentId, { roadCoverage, waterAt = () => false, night = false }: {
  roadCoverage?: ((point: Vector2) => number) | undefined
  waterAt?: (point: Vector2) => boolean
  night?: boolean
} = {}) {
  surfaces.length = 0
  const camera = { width: 200, height: 200, scrollX: 0, scrollY: 0, rotation: 0, zoom: 1 }
  const images: { x: number; y: number; visible: boolean; depth: number }[] = []
  const scene = {
    cameras: { main: camera },
    add: { image(x: number, y: number) {
      const image = {
        x, y, visible: true, depth: 0,
        setOrigin() { return this }, setDisplaySize() { return this },
        setDepth(depth: number) { this.depth = depth; return this },
        setVisible(visible: boolean) { this.visible = visible; return this }, destroy() {},
      }
      images.push(image)
      return image
    } },
  } as unknown as Phaser.Scene
  const empty = buildTrackGeometry({ routeKind: 'point-to-point', terrain: EMPTY_TERRAIN, points: [] })
  const geometry: TrackGeometry = {
    ...empty,
    path: {
      ...empty.path,
      terrainSurface: { ...empty.path.terrainSurface, materialAt: point => waterAt(point) ? 'water' : 'grass' },
    },
  }
  const renderer = new SnowTrackRenderer(scene, geometry, 'medium', { night, roadCoverage, environment })
  const rival = {
    id: 'rival', x: 1000, y: 1000, angle: 0, speed: 200, slip: 40, braking: true,
    grounded: true, structureRunId: null, finishedAt: null, currentSurface: 'grass', pathIndex: 0,
  } as RaceVehicle
  return { camera, images, renderer, rival }
}

it.each([
  ['grass', 'grass'], ['desert', 'sand'], ['cityscape', 'rubber'], ['kids-room', 'carpet'],
] as const)('preserves offscreen rival marks on %s until the camera returns', (environment, material) => {
  const { camera, images, renderer, rival } = fixture(environment)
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

it.each([false, true])('breaks dense snow grooves at ice and open water with night=%s', night => {
  const { renderer, rival } = fixture('desert', {
    roadCoverage: () => 1, night,
    waterAt: ({ x }) => x >= 1040 && x < 1070,
  })
  const drive = (x: number, currentSurface: RaceVehicle['currentSurface'] = 'street') => {
    renderer.render([{ ...rival, x, currentSurface }], .05, 0)
  }
  drive(1000)
  drive(1010)
  drive(1020, 'ice')
  drive(1030, 'ice')
  drive(1040)
  drive(1050)
  drive(1060)
  drive(1070)
  drive(1080)
  drive(1090)

  const segments = surfaces.flatMap(surface => surface.paint.mock.calls.map(([segment]) => segment))
  expect(segments).toHaveLength(4)
  expect(segments.map(segment => [segment.from.x, segment.to.x])).toEqual([
    [990, 1000], [990, 1000], [1070, 1080], [1070, 1080],
  ])
  expect(segments.every(segment => segment.material === 'snow')).toBe(true)
  renderer.destroy()
})

it('keeps both lighting variants below lane markings with distinct groove treatments', () => {
  const sample = (night: boolean) => {
    const { renderer, rival, images } = fixture('grass', { roadCoverage: () => 1, night })
    renderer.render([rival], .05, 0)
    renderer.render([{ ...rival, x: 1010 }], .05, 0)
    const segment = surfaces[0]?.paint.mock.calls[0]?.[0]
    renderer.destroy()
    return { depth: images[0]?.depth ?? Infinity, segment }
  }
  const day = sample(false), night = sample(true)
  expect(day.depth).toBeLessThan(ROAD_MARKINGS_DEPTH)
  expect(night.depth).toBe(day.depth)
  expect(day.segment.width).toBeGreaterThan(night.segment.width)
  expect(night.segment.strength).toBeGreaterThan(day.segment.strength)
})
