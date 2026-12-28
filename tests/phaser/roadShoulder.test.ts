// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import {
  buildRoadRibbonQuads,
  type RoadRibbonQuad,
} from '@/presentation/environments/roadRibbonQuads'
import { createEditorRoadBitmapLayers } from '@/presentation/environments/meadowBitmapTiles'
import { fillRoadPolygon, paintGradeShoulder, paintRoadShoulders } from '@/presentation/environments/roadShoulder'

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  getEnvironmentBitmapArt: () => ({ daylight: {} }),
}))

const STRIP_WIDTH = 128
const STRIP_HEIGHT = 1024

function straightQuad(length = 240): RoadRibbonQuad {
  const geometry = buildTrackGeometry({
    routeKind: 'point-to-point',
    points: [
      { x: 0, y: 0, surface: 'street' },
      { x: length, y: 0, surface: 'street' },
    ],
    terrain: EMPTY_TERRAIN,
  })
  const quad = buildRoadRibbonQuads(geometry.path, geometry.ribbon)[0]
  if (!quad) throw new Error('Expected a road ribbon quad')
  return quad
}

function recordingContext() {
  const transforms: DOMMatrix2DInit[] = []
  const paths: number[][] = []
  let current: number[] = []
  const pattern = {
    setTransform: vi.fn((transform: DOMMatrix2DInit) =>
      transforms.push(transform),
    ),
  }
  const recording = {
    save: vi.fn(), restore: vi.fn(), clip: vi.fn(),
    createPattern: vi.fn(() => pattern),
    set fillStyle(_value: string | CanvasPattern | CanvasGradient) {},
    beginPath: vi.fn(() => {
      current = []
      paths.push(current)
    }),
    moveTo: vi.fn((x: number, y: number) => current.push(x, y)),
    lineTo: vi.fn((x: number, y: number) => current.push(x, y)),
    closePath: vi.fn(),
    fill: vi.fn(),
  }
  const canvas = document.createElement('canvas')
  Object.defineProperty(canvas, 'getContext', { value: () => recording })
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Missing recording context')
  return { context, transforms, paths, pattern }
}

const strip = document.createElement('canvas')
strip.width = STRIP_WIDTH
strip.height = STRIP_HEIGHT

describe('road mask seam coverage', () => {
  it('covers one mask texel only on joined edges and limits the overlap to half a sample', () => {
    const { context, paths } = recordingContext()
    const start = straightQuad()
    const next = { ...start, from: { ...start.from, distance: 6 }, to: { ...start.to, distance: 12 } }
    fillRoadPolygon(context, start.road, start, 1.5)
    fillRoadPolygon(context, next.road, next, 0)
    fillRoadPolygon(context, next.road, next, 1.5)
    fillRoadPolygon(context, next.road, next, 20)
    expect(paths[0]?.[0]).toBeCloseTo(start.from.x)
    expect(paths[1]?.[0]).toBeCloseTo(next.from.x)
    expect(paths[2]?.[0]).toBeCloseTo(next.from.x - 1.5)
    expect(paths[2]?.[6]).toBeCloseTo(next.from.x - 1.5)
    expect(paths[3]?.[0]).toBeCloseTo(next.from.x - 3)
    expect(paths[3]?.[2]).toBeCloseTo(next.to.x)
  })
})

describe('paintRoadShoulders', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('draws both shoulders inside the transparent strip gutters from a half-unit pavement inset along the road tangent', () => {
    const { context, transforms, paths, pattern } = recordingContext()
    paintRoadShoulders(context, [straightQuad()], strip)

    expect(pattern.setTransform).toHaveBeenCalledTimes(2)
    for (const [index, sign] of [1, -1].entries()) {
      const transform = requireFixture(transforms[index])
      expect(transform.a).toBeCloseTo(0)
      expect(transform.b).toBeCloseTo(sign * 14 / 64)
      expect(transform.c).toBeCloseTo(0.25)
      expect(transform.d).toBeCloseTo(0)
    }
    expect(paths).toHaveLength(2)
    expect(paths[0]?.[1]).toBeCloseTo(35.5)
    expect(paths[0]?.[5]).toBeCloseTo(36 + 12.25)
    expect(paths[1]?.[1]).toBeCloseTo(-35.5)
    expect(paths[1]?.[5]).toBeCloseTo(-36 - 12.25)
    expect(context.fill).toHaveBeenCalledTimes(2)
  })

  it('keeps longitudinal phase continuous and fits an integer number of repeats to closed loops', () => {
    const { context, transforms } = recordingContext()
    const first = straightQuad()
    paintRoadShoulders(
      context,
      [{ ...first, from: { ...first.from, distance: 120 } }],
      strip,
      720,
    )

    expect(transforms[0]?.e).toBeCloseTo(-120)
    expect(transforms[0]?.f).toBeCloseTo(first.road[0].y)
    expect(transforms[0]?.c).toBeCloseTo(240 / STRIP_HEIGHT)
  })

  it('keeps adjacent shoulder polygons and texture phases joined', () => {
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [
        { x: 0, y: 0, surface: 'street' },
        { x: 400, y: 0, surface: 'street' },
      ],
      terrain: EMPTY_TERRAIN,
    })
    const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon).slice(
      0,
      2,
    )
    const { context, transforms, paths } = recordingContext()
    paintRoadShoulders(context, quads, strip)

    const current = requireFixture(transforms[0])
    const next = requireFixture(transforms[2])
    expect(current.e).toBeCloseTo(requireFixture(next.e))
    expect(current.f).toBeCloseTo(requireFixture(next.f))
    for (const side of [0, 1]) {
      const near = requireFixture(paths[side])
      const far = requireFixture(paths[side + 2])
      expect(near[2]).toBeCloseTo(requireFixture(far[0]))
      expect(near[3]).toBeCloseTo(requireFixture(far[1]))
      expect(near[4]).toBeCloseTo(requireFixture(far[6]))
      expect(near[5]).toBeCloseTo(requireFixture(far[7]))
    }
  })

  it('skips degenerate quads and rejects a malformed source strip', () => {
    const { context, pattern } = recordingContext()
    const quad = straightQuad()
    paintRoadShoulders(context, [{ ...quad, to: { ...quad.from } }], strip)
    expect(pattern.setTransform).not.toHaveBeenCalled()
    const malformed = document.createElement('canvas')
    malformed.width = STRIP_WIDTH - 1
    expect(() => paintRoadShoulders(context, [quad], malformed)).toThrow('Unexpected road shoulder strip dimensions')
  })

  it('bevels uphill and downhill surface shoulders equally, leaving flats and ramps clear', () => {
    const { context, paths } = recordingContext()
    const quad = straightQuad()
    paintGradeShoulder(context, quad, 'grass', false)
    paintGradeShoulder(context, { ...quad, grade: 0.25, from: { ...quad.from, structure: 'jump' } }, 'grass', false)
    paintGradeShoulder(context, { ...quad, grade: 0.25, to: { ...quad.to, structure: 'overpass' } }, 'grass', false)
    expect(paths).toHaveLength(0)
    paintGradeShoulder(context, { ...quad, grade: 0.25 }, 'grass', false)
    const uphill = paths.splice(0)
    expect(uphill).toHaveLength(6)
    paintGradeShoulder(context, { ...quad, grade: -0.25 }, 'grass', true)
    expect(paths).toEqual(uphill)
    expect(context.restore).toHaveBeenCalledTimes(2)
  })

  it('refreshes the edited shoreline without evicting distant road tiles', () => {
    vi.stubGlobal('Path2D', class {
      rect = vi.fn()
      moveTo = vi.fn()
      lineTo = vi.fn()
      closePath = vi.fn()
    })
    const tiles = (column: number) => {
      const geometry = buildTrackGeometry({
        routeKind: 'point-to-point',
        points: [{ x: 0, y: 115, surface: 'street' }, { x: 1200, y: 115, surface: 'street' }],
        terrain: { cellSize: 32, cells: [{ column, row: 5, kind: 'water' }] },
      })
      const layers = requireFixture(createEditorRoadBitmapLayers(geometry, false, 'grass', 'local-ground'))
      const key = requireFixture(layers.road.tileContentKey)
      return (id: string) => requireFixture(key.call(layers.road, id))
    }
    const originalKey = tiles(3)
    const editedKey = tiles(4)
    expect(originalKey('0:0')).not.toBe(editedKey('0:0'))
    expect(originalKey('3:0')).toBe(editedKey('3:0'))
  })

  it('keeps shoulders off elevated spans and out of water without clipping the subsequent pavement', () => {
    const { context, pattern } = recordingContext()
    const quad = straightQuad()
    vi.stubGlobal('Path2D', class {})
    const clip = new Path2D()
    paintRoadShoulders(context, [
      { ...quad, from: { ...quad.from, structure: 'overpass' } },
      { ...quad, to: { ...quad.to, structure: 'jump' } },
      quad,
    ], strip, undefined, clip)
    expect(pattern.setTransform).toHaveBeenCalledTimes(2)
    expect(context.clip).toHaveBeenCalledWith(clip, 'evenodd')
    expect(context.restore).toHaveBeenCalledOnce()
  })
})
