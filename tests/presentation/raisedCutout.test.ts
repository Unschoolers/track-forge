import { expect, it, vi } from 'vitest'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { raisedCutout } from '@/presentation/environments/raisedCutout'

const { transform, save, restore } = vi.hoisted(() => ({
  transform: vi.fn(() => ({ a: 1, b: 0 })), save: vi.fn(), restore: vi.fn(),
}))
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context: { getTransform: transform, save, restore } }),
}))

it('casts a raised silhouette in stamp pixels regardless of local turn, with shorter shadows at night', () => {
  const { context } = createArtCanvas(192)
  const height = 6
  const sun = projectSunShadow({ x: 0, y: 0 }, height)
  const paint = vi.fn(() => ({ x: context.shadowOffsetX, y: context.shadowOffsetY }))
  raisedCutout(context, height, false, paint)
  expect(paint).toHaveLastReturnedWith(sun)
  expect(save).toHaveBeenCalledBefore(paint)
  expect(restore).toHaveBeenCalledAfter(paint)
  transform.mockReturnValue({ a: 0, b: -2 })
  raisedCutout(context, height, false, paint)
  expect(paint).toHaveLastReturnedWith({ x: sun.x * 2, y: sun.y * 2 })
  raisedCutout(context, height, true, paint)
  expect(context.shadowOffsetX).toBeGreaterThan(0)
  expect(context.shadowOffsetX).toBeLessThan(sun.x * 2)
  expect(context.shadowOffsetX / context.shadowOffsetY).toBeCloseTo(sun.x / sun.y)
  expect(paint).toHaveBeenCalledTimes(3)
  expect(restore).toHaveBeenCalledTimes(3)
})
