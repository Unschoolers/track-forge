import { expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { paintDaySnowRoad } from '@/presentation/environments/daySnowMaterials'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'

it('covers the road with packed snow and wears two continuous lanes through it', () => {
  const geometry = buildTrackGeometry({
    routeKind: 'point-to-point',
    terrain: EMPTY_TERRAIN,
    points: [{ x: 0, y: 0, surface: 'street' }, { x: 120, y: 0, surface: 'street' }],
  })
  const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon).slice(0, 2)
  const paths: [number, number][][] = []
  const erased: [number, number][][][] = []
  let vertices: [number, number][] = []
  const pattern = { setTransform: vi.fn() }
  const context = {
    globalAlpha: 1, globalCompositeOperation: 'source-over',
    createPattern: vi.fn(() => pattern), fillRect: vi.fn(), save: vi.fn(),
    restore: () => { context.globalCompositeOperation = 'source-over' },
    beginPath: () => { paths.length = 0 },
    moveTo: (x: number, y: number) => { vertices = [[x, y]] },
    lineTo: (x: number, y: number) => { vertices.push([x, y]) },
    closePath: () => { paths.push(vertices) },
    fill: () => {
      if (context.globalCompositeOperation === 'destination-out') erased.push([...paths])
    },
  }
  const snow = { width: 1024 } as HTMLCanvasElement
  const origin = { x: 0, y: -36 }, extent = { x: 120, y: 72 }
  paintDaySnowRoad(context as unknown as CanvasRenderingContext2D, quads, snow, { origin, extent, environment: 'grass' })

  expect(context.createPattern).toHaveBeenCalledWith(snow, 'repeat')
  expect(context.fillRect).toHaveBeenCalledWith(0, -36, 120, 72)
  const outer = requireFixture(erased[0]), inner = requireFixture(erased[1])
  const left = requireFixture(outer[0]), right = requireFixture(outer[1])
  const nextLeft = requireFixture(outer[2]), innerLeft = requireFixture(inner[0])
  expect(outer).toHaveLength(4)
  expect(inner).toHaveLength(4)
  expect(left.every(([, y]) => y > 0)).toBe(true)
  expect(right.every(([, y]) => y < 0)).toBe(true)
  expect(left[1]).toEqual(nextLeft[0])
  expect(left[2]).toEqual(nextLeft[3])
  expect(requireFixture(innerLeft[0])[1]).toBeLessThan(requireFixture(left[0])[1])
  expect(requireFixture(innerLeft[3])[1]).toBeGreaterThan(requireFixture(left[3])[1])
})
