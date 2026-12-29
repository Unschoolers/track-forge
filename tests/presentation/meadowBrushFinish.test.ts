// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { GRASS_MATERIALS, PAINT_TILE_SIZE, type GrassMaterial } from '@/domain/track/texturePaint'
import { paintMeadowBrush } from '@/presentation/environments/meadow/brushFinish'

function recordFinish(material: GrassMaterial, chunk: { x: number; y: number }, scale: number,
  region = { x: 0, y: 0, width: PAINT_TILE_SIZE * scale, height: PAINT_TILE_SIZE * scale }, night = false) {
  const positions: [number, number][] = []
  const setTransform = vi.fn<CanvasPattern['setTransform']>()
  const position = (x: number, y: number) => {
    positions.push([+(x + chunk.x * PAINT_TILE_SIZE).toFixed(6), +(y + chunk.y * PAINT_TILE_SIZE).toFixed(6)])
  }
  const ctx = {
    save: vi.fn(), restore: vi.fn(), scale: vi.fn(), translate: vi.fn(position), rotate: vi.fn(),
    createImageData: vi.fn((width: number, height: number) => new ImageData(width, height)),
    putImageData: vi.fn(), fillRect: vi.fn(), drawImage: vi.fn(),
    beginPath: vi.fn(), moveTo: vi.fn(material === 0 ? position : undefined), quadraticCurveTo: vi.fn(),
    stroke: vi.fn(), lineTo: vi.fn(), fill: vi.fn(), ellipse: vi.fn(position), arc: vi.fn(),
    createPattern: vi.fn(() => ({ setTransform })),
    globalAlpha: 1,
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockImplementation(function (this: HTMLCanvasElement) {
    return { ...ctx, canvas: this }
  })
  const canvas = document.createElement('canvas').getContext('2d')
  if (!canvas) throw new Error('Expected a recording canvas context')
  const source = document.createElement('canvas')
  source.width = source.height = PAINT_TILE_SIZE
  paintMeadowBrush(canvas, source, material, chunk, { scale, region, night })
  return { positions, ctx: { ...ctx, globalAlpha: canvas.globalAlpha }, transform: setTransform.mock.calls[0]?.[0] }
}

vi.stubGlobal('ImageData', class {
  readonly data: Uint8ClampedArray
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4)
  }
})
afterEach(() => vi.restoreAllMocks())

describe.each(GRASS_MATERIALS)('Meadow $label finish', ({ id }) => {
  it('anchors strokes and patches to the same signed world cells across tiles and bake resolutions', () => {
    const halfWindow = 24
    const leftScale = .75
    const rightScale = 2.5
    const left = recordFinish(id, { x: -2, y: -1 }, leftScale,
      { x: (PAINT_TILE_SIZE - halfWindow) * leftScale, y: 0, width: 2 * halfWindow * leftScale, height: PAINT_TILE_SIZE * leftScale })
    const right = recordFinish(id, { x: -1, y: -1 }, rightScale,
      { x: -halfWindow * rightScale, y: 0, width: 2 * halfWindow * rightScale, height: PAINT_TILE_SIZE * rightScale })
    expect(left.positions.length).toBeGreaterThan(10)
    expect(right.positions).toEqual(left.positions)
  })

  it('varies relative to each tile origin and draws fewer marks for a small brush mask', () => {
    const chunk = { x: 0, y: 0 }
    const tile = recordFinish(id, chunk, 1)
    const west = recordFinish(id, { x: -1, y: 0 }, 1)
    const cropped = recordFinish(id, chunk, 1, { x: 32, y: 32, width: 16, height: 16 })
    expect(west.positions.map(([x, y]) => [x + PAINT_TILE_SIZE, y])).not.toEqual(tile.positions)
    expect(cropped.positions.length).toBeLessThan(tile.positions.length)
  })

  it('keeps identical placement with weaker accents at night', () => {
    const day = recordFinish(id, { x: 0, y: 0 }, 1)
    const night = recordFinish(id, { x: 0, y: 0 }, 1, undefined, true)
    expect(night.positions).toEqual(day.positions)
    expect(night.ctx.globalAlpha).toBeGreaterThan(0)
    expect(night.ctx.globalAlpha).toBeLessThan(day.ctx.globalAlpha)
    expect(night.ctx.restore).toHaveBeenCalledTimes(night.ctx.save.mock.calls.length)
  })
})

it('continues the original texture phase across both axes without mirroring illumination', () => {
  const scale = 2.5
  const { transform: northwest } = recordFinish(2, { x: -1, y: -1 }, scale)
  const { transform: southeast } = recordFinish(2, { x: 0, y: 0 }, scale)
  expect(northwest?.a).toBeGreaterThan(0)
  expect(northwest?.d).toBeGreaterThan(0)
  expect(northwest).toMatchObject({ e: PAINT_TILE_SIZE * scale, f: PAINT_TILE_SIZE * scale })
  expect(southeast).toMatchObject({ e: 0, f: 0, a: northwest?.a, d: northwest?.d })
})
