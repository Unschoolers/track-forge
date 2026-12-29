import { expect, it } from 'vitest'
import { paintMaskBounds } from '@/presentation/environments/texturePaint'
import { MASK_GRID, MASK_PADDING } from '@/presentation/environments/texturePaintMasks'

const SIDE = MASK_GRID + 2 * MASK_PADDING
const data = () => new Uint8ClampedArray(SIDE * SIDE * 4)
const offset = (x: number, y: number) => (y * SIDE + x) * 4 + 3

it('omits empty contributions even when an unused color channel is nonzero', () => {
  const mask = data()
  mask[0] = 255
  expect(paintMaskBounds(mask, 680)).toBeUndefined()
})

it.each([180, 254, 310, 382, 510, 680])('contains the bilinear footprint including both gutters at %i px', size => {
  const scale = size / MASK_GRID
  for (let i = 0; i < SIDE; i++) {
    const mask = data()
    const j = SIDE - 1 - i
    mask[offset(i, j)] = 1
    const region = paintMaskBounds(mask, size)
    if (!region) throw new Error('Missing nonempty contribution')
    const { x, y, width, height } = region
    expect(x).toBeGreaterThanOrEqual(0)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(size)
    expect(y + height).toBeLessThanOrEqual(size)
    expect(x).toBeLessThanOrEqual(Math.max(0, (i - MASK_PADDING - .5) * scale))
    expect(y).toBeLessThanOrEqual(Math.max(0, (j - MASK_PADDING - .5) * scale))
    expect(x + width).toBeGreaterThanOrEqual(Math.min(size, (i - MASK_PADDING + 1.5) * scale))
    expect(y + height).toBeGreaterThanOrEqual(Math.min(size, (j - MASK_PADDING + 1.5) * scale))
    expect(width).toBeLessThanOrEqual(3 * scale + 2)
  }
})

it('retains both contributing corners when a full tile is needed', () => {
  const mask = data()
  mask[offset(SIDE - 1, 0)] = 1
  mask[offset(0, SIDE - 1)] = 255
  expect(paintMaskBounds(mask, 680)).toEqual({ x: 0, y: 0, width: 680, height: 680 })
})

it('retains separated islands in a row and ignores transparent rows between them', () => {
  const mask = data()
  mask[offset(5, 9)] = 1
  mask[offset(44, 9)] = 1
  mask[offset(15, 35)] = 1
  expect(paintMaskBounds(mask, MASK_GRID)).toEqual({ x: 3, y: 7, width: 42, height: 29 })
})
