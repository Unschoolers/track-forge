import { expect, it } from 'vitest'
import { applyAsphaltWear } from '@/presentation/environments/asphaltWear'

const WIDTH = 101
const HEIGHT = 73

function fixture() {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let i = 0; i < pixels.length; i += 4) pixels.set([200, 120, 80, (i / 4) % WIDTH], i)
  return pixels
}

function sample(pixels: Uint8ClampedArray, x: number, y: number) {
  const offset = (y * WIDTH + x) * 4
  return [...pixels.slice(offset, offset + 4)]
}

it('adds two soft wheel paths but preserves the centre, shoulders and every alpha', () => {
  const pixels = fixture()
  const source = pixels.slice()
  applyAsphaltWear(pixels, WIDTH, HEIGHT)
  expect(sample(pixels, 0, 0)).toEqual(sample(source, 0, 0))
  expect(sample(pixels, 50, 0)).toEqual(sample(source, 50, 0))
  expect(sample(pixels, 100, 0)).toEqual(sample(source, 100, 0))
  expect(sample(pixels, 32, 0)[0]).toBeLessThan(170)
  expect(sample(pixels, 68, 0)[0]).toBeLessThan(180)
  expect(sample(pixels, 25, 0)[0]).toBeGreaterThan(sample(pixels, 32, 0)[0] ?? 0)
  for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(source[i])
  for (let i = 0; i < pixels.length; i += 4) expect(pixels[i]).toBeGreaterThanOrEqual(150)
})

it('is deterministic, varies smoothly along the strip and matches the repeat seam', () => {
  const pixels = fixture()
  const copy = fixture()
  applyAsphaltWear(pixels, WIDTH, HEIGHT)
  applyAsphaltWear(copy, WIDTH, HEIGHT)
  expect(pixels).toEqual(copy)
  const rowSize = WIDTH * 4
  expect(pixels.slice(0, rowSize)).toEqual(pixels.slice(-rowSize))
  expect(sample(pixels, 32, 0)).not.toEqual(sample(pixels, 32, 17))
  for (let y = 1; y < HEIGHT; y++) {
    expect(Math.abs((sample(pixels, 32, y)[0] ?? 0) - (sample(pixels, 32, y - 1)[0] ?? 0))).toBeLessThan(8)
  }
})

it('rejects a malformed strip instead of silently clipping it', () => {
  expect(() => applyAsphaltWear(new Uint8ClampedArray(4), WIDTH, HEIGHT)).toThrow('Invalid asphalt strip')
})
