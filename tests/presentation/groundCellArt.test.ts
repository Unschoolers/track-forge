// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { createGroundCellArt } from '@/presentation/environments/groundCellArt'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS } from '@/presentation/environments/groundTexture'
import { paintWetGround } from '@/presentation/environments/wetGroundArt'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/environments/environmentTileImage', () => ({ getEnvironmentTileImage: vi.fn() }))
vi.mock('@/presentation/environments/wetGroundArt', () => ({ paintWetGround: vi.fn() }))

type DrawImage = (image: CanvasImageSource, x: number, y: number, ...rect: number[]) => void

function setupSources() {
  const sources = Array.from({ length: GROUND_TILE_VARIANTS }, () => document.createElement('canvas'))
  vi.mocked(getEnvironmentTileImage).mockImplementation((_, variant) => requireFixture(sources[variant]))
  const drawings = new WeakMap<HTMLCanvasElement, ReturnType<typeof vi.fn<DrawImage>>>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockImplementation(function (this: HTMLCanvasElement) {
    const drawImage = vi.fn<DrawImage>()
    const context: Pick<CanvasRenderingContext2D, 'canvas' | 'drawImage'> = { canvas: this, drawImage }
    drawings.set(this, drawImage)
    return context
  })
  return { sources, drawings }
}

describe('nonoverlapping Meadow ground art', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it.each([
    { night: false, count: 8, neighborFrames: [2, 3, 0, 6, 7, 4, 2, 3, 0] },
    { night: true, count: 32, neighborFrames: [4, 1, 2, 7, 2, 1, 6, 3, 0] },
  ])('shares identical neighborhoods and preserves the padded draw order at negative coordinates (night=$night)', ({ night, count, neighborFrames }) => {
    const { sources, drawings } = setupSources()
    const baked = createGroundCellArt(night, true, false)
    expect(baked.cells).toHaveLength(count)
    expect(baked.index(-1, -1)).toBe(baked.index(7, 7))
    expect(baked.index(-1, -1)).not.toBe(baked.index(0, 0))
    const cell = requireFixture(baked.cells[baked.index(-1, -1)])
    expect(cell).toMatchObject({ width: GROUND_TILE_SIZE, height: GROUND_TILE_SIZE })
    const offsets = [-320, -64, 192]
    expect(drawings.get(cell)?.mock.calls).toEqual(neighborFrames.map((variant, index) => [
      sources[variant], offsets[index % offsets.length], offsets[Math.floor(index / offsets.length)],
    ]))
    expect(getEnvironmentTileImage).toHaveBeenCalledTimes(GROUND_TILE_VARIANTS)
    expect(getEnvironmentTileImage).toHaveBeenCalledWith('grass', 0, night, true)
    expect(paintWetGround).not.toHaveBeenCalled()
  })

  it('uses the low-quality diffuse artwork and applies weather once per padded source', () => {
    const { sources, drawings } = setupSources()
    const baked = createGroundCellArt(true, false, true)
    expect(getEnvironmentTileImage).toHaveBeenCalledWith('grass', 0, true, false)
    const wetSources = vi.mocked(paintWetGround).mock.calls.map(([context, options], variant) => {
      expect(options).toEqual({ environment: 'grass', variant, night: true, left: 64, top: 64 })
      expect(drawings.get(context.canvas)).toHaveBeenCalledExactlyOnceWith(sources[variant], 0, 0)
      return context.canvas
    })
    expect(wetSources).toHaveLength(GROUND_TILE_VARIANTS)
    const cell = requireFixture(baked.cells[baked.index(0, 0)])
    expect(drawings.get(cell)).toHaveBeenNthCalledWith(5, wetSources[0], -64, -64)
  })
})
