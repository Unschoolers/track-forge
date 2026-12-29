import { afterEach, expect, it, vi } from 'vitest'
import { getEnvironmentTileImage, GROUND_TILE_PADDING } from '@/presentation/environments/environmentTileImage'
import { GROUND_TILE_VARIANTS, groundTileVariant } from '@/presentation/environments/groundTexture'

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  getEnvironmentBitmapArt: () => ({}), paintBitmapGround: vi.fn(),
}))

afterEach(() => vi.unstubAllGlobals())

it('bakes padded, cached stars only into Kids’ Room night tiles', () => {
  const context = {
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
    fill: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(),
    lineTo: vi.fn(), setLineDash: vi.fn(), stroke: vi.fn(), arc: vi.fn(), quadraticCurveTo: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  }
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  const variant = groundTileVariant(-1, 0)
  getEnvironmentTileImage('kids-room', variant, false)
  getEnvironmentTileImage('cityscape', variant, true)
  expect(context.createRadialGradient).not.toHaveBeenCalled()
  const tile = getEnvironmentTileImage('kids-room', variant, true)
  expect(context.translate).toHaveBeenNthCalledWith(1, GROUND_TILE_PADDING, GROUND_TILE_PADDING)
  const lights = context.createRadialGradient.mock.calls.length
  expect(lights).toBeGreaterThan(0)
  expect(context.save.mock.calls.length).toBe(context.restore.mock.calls.length)
  expect(getEnvironmentTileImage('kids-room', variant - GROUND_TILE_VARIANTS, true)).toBe(tile)
  expect(context.createRadialGradient).toHaveBeenCalledTimes(lights)
  getEnvironmentTileImage('kids-room', 3, true)
  expect(context.quadraticCurveTo).toHaveBeenCalledTimes(1)
  expect(context.setLineDash).toHaveBeenCalledWith([2, 3])
})
