// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { extractMagenta, paintSelector } from '@/ui/admin/contentStudio/studioPaint'
import { recolorBodyPixels } from '@/presentation/vehiclePaintArt'

it('keys shaded magenta while preserving opaque gold, glass and transparency', () => {
  const pixels = new Uint8ClampedArray([132, 12, 136, 128, 255, 219, 0, 255, 9, 43, 85, 255, 255, 0, 255, 0])
  const mask = pixels.slice()
  expect(extractMagenta(mask)).toBeCloseTo(128 / 638)
  const original = pixels.slice()
  recolorBodyPixels(pixels, 'red', 'red', undefined, mask)
  expect([...pixels.slice(0, 4)]).toEqual([136, 12, 12, 128])
  expect(pixels.slice(4)).toEqual(original.slice(4))
})

it('starts with factory paint and supports mask inspection and magenta as a finish', () => {
  const change = vi.fn()
  const select = paintSelector('red', change).querySelector('select')
  if (!select) throw new Error('Missing paint selector')
  expect(select.value).toBe('red')
  for (const value of ['mask', 'magenta', 'source']) {
    select.value = value
    select.dispatchEvent(new Event('change'))
    expect(change).toHaveBeenLastCalledWith(value)
  }
})

it('retains bright highlights and opaque white panels on keyed bodies', () => {
  const pixels = new Uint8ClampedArray([255, 0, 255, 255, 255, 220, 255, 255])
  const mask = pixels.slice()
  extractMagenta(mask)
  const black = pixels.slice()
  recolorBodyPixels(pixels, 'yellow', 'white', undefined, mask)
  expect(pixels[0]).toBeGreaterThan(245)
  recolorBodyPixels(black, 'green', 'green', undefined, mask)
  expect(black[0]).toBeLessThan(80)
  expect(black[4]).toBeGreaterThan(200)
  const green = new Uint8ClampedArray([255, 0, 255, 255])
  recolorBodyPixels(green, 'yellow', 'black', undefined, mask)
  expect([...green]).toEqual([0, 255, 0, 255])
})

it('offers the original bundled factory finish independently of unlocked paints', () => {
  const change = vi.fn()
  const select = paintSelector('factory', change).querySelector('select')
  if (!select) throw new Error('Missing paint selector')
  expect(select.value).toBe('factory')
  for (const value of ['green', 'factory']) {
    select.value = value
    select.dispatchEvent(new Event('change'))
    expect(change).toHaveBeenLastCalledWith(value)
  }
})
