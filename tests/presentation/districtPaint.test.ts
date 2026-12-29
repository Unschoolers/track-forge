import { describe, expect, it } from 'vitest'
import { paintDistrictPixels } from '@/presentation/environments/districtPaint'
import { DISTRICT_CELL, DISTRICT_FINISHES } from '@/presentation/environments/districtCatalog'
import { isMagentaPaint } from '@/presentation/paintKey'

describe('district paint', () => {
  it.each(['city-bench', 'city-festival', 'old-town-block', 'downtown-block', 'freight-block'] as const)(
    'repaints only keyed pigment on %s with stable shading and transparency', feature => {
      const other = [115, 115, 115, 255, 93, 142, 181, 200, 177, 87, 44, 255, 0, 0, 0, 0]
      const colors = new Set<string>()
      for (let finish = 0; finish < DISTRICT_FINISHES; finish++) {
        const pixels = new Uint8ClampedArray([210, 90, 210, 211, 148, 28, 148, 255, ...other])
        paintDistrictPixels(pixels, feature, 0, finish)
        const [r = 0, g = 0, b = 0, alpha] = pixels
        expect(isMagentaPaint(r, g, b)).toBe(false)
        expect(alpha).toBe(211)
        expect([...pixels.slice(8)]).toEqual(other)
        expect(r).toBeGreaterThan(pixels[4] ?? 0)
        expect(g).toBeGreaterThan(pixels[5] ?? 0)
        expect(b).toBeGreaterThan(pixels[6] ?? 0)
        colors.add([r, g, b].join())
      }
      expect(colors.size).toBe(DISTRICT_FINISHES)
    },
  )

  it('changes container paint by bay and keeps the next scanline aligned', () => {
    const data = new Uint8ClampedArray(DISTRICT_CELL * 2 * 4)
    const positions = [25, 50, 78, 140, 161]
    for (const x of positions) {
      for (const y of [0, 1]) data.set([224, 47, 224, 255], (y * DISTRICT_CELL + x) * 4)
    }
    paintDistrictPixels(data, 'freight-block', 0, 3)
    expect(new Set(positions.map(x => data.slice(x * 4, x * 4 + 3).join())).size).toBe(positions.length)
    expect(data.slice(0, DISTRICT_CELL * 4)).toEqual(data.slice(DISTRICT_CELL * 4))
  })
})

it('keeps blue glass, berry-red decals, near-neutral metal and hidden RGB byte-identical', () => {
  const protectedPixels = [
    44, 41, 226, 255,
    220, 32, 37, 255,
    67, 61, 68, 176,
    255, 0, 255, 0,
  ]
  for (let finish = 0; finish < DISTRICT_FINISHES; finish++) {
    const pixels = new Uint8ClampedArray([...protectedPixels, 205, 40, 210, 100])
    paintDistrictPixels(pixels, 'city-festival', 0, finish)
    expect([...pixels.slice(0, protectedPixels.length)]).toEqual(protectedPixels)
    expect(pixels.at(-1)).toBe(100)
  }
})
