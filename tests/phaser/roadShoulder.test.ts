// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import {
  buildRoadRibbonQuads,
  type RoadRibbonQuad,
} from '@/presentation/environments/roadRibbonQuads'
import { createEditorRoadBitmapLayers } from '@/presentation/environments/meadowBitmapTiles'
import { paintRoadShoulders } from '@/presentation/environments/roadShoulder'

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

describe('paintRoadShoulders', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('draws both shoulders inside the transparent strip gutters from a half-unit pavement inset along the road tangent', () => {
    const { context, transforms, paths, pattern } = recordingContext()
    paintRoadShoulders(context, [straightQuad()], strip)

    expect(pattern.setTransform).toHaveBeenCalledTimes(2)
    expect(transforms[0]?.a).toBeCloseTo(0)
    expect(transforms[0]?.b).toBeCloseTo(14 / 64)
    expect(transforms[0]?.c).toBeCloseTo(0.25)
    expect(transforms[0]?.d).toBeCloseTo(0)
    expect(transforms[1]?.a).toBeCloseTo(0)
    expect(transforms[1]?.b).toBeCloseTo(-14 / 64)
    expect(transforms[1]?.c).toBeCloseTo(0.25)
    expect(transforms[1]?.d).toBeCloseTo(0)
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

    expect(transforms[0]?.e).toBeCloseTo(transforms[2]?.e ?? Number.NaN)
    expect(transforms[0]?.f).toBeCloseTo(transforms[2]?.f ?? Number.NaN)
    expect(paths[0]?.[2]).toBeCloseTo(paths[2]?.[0] ?? Number.NaN)
    expect(paths[0]?.[3]).toBeCloseTo(paths[2]?.[1] ?? Number.NaN)
    expect(paths[0]?.[4]).toBeCloseTo(paths[2]?.[6] ?? Number.NaN)
    expect(paths[0]?.[5]).toBeCloseTo(paths[2]?.[7] ?? Number.NaN)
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
      return createEditorRoadBitmapLayers(geometry, false, 'grass', 'local-ground')?.road
    }
    const before = tiles(3)
    const after = tiles(4)
    expect(before?.tileContentKey?.('0:0')).toBeDefined()
    expect(before?.tileContentKey?.('0:0')).not.toBe(after?.tileContentKey?.('0:0'))
    expect(before?.tileContentKey?.('3:0')).toBeDefined()
    expect(before?.tileContentKey?.('3:0')).toBe(after?.tileContentKey?.('3:0'))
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
