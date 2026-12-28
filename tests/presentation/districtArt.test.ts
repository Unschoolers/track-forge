import { describe, expect, it, vi } from 'vitest'
import { drawDistrict } from '@/presentation/environments/districtArt'
import { lightDistrictWindows } from '@/presentation/environments/districtSheet'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { environmentPaintMaterial } from '@/presentation/environments/grassPaintMaterials'
import { districtSheet, getSceneryBitmap } from '@/presentation/environments/sceneryBitmapArt'

const { daySheet, nightSheet, draw, masks } = vi.hoisted(() => {
  const masks: [number, string][][] = []
  return { daySheet: {}, nightSheet: {}, draw: vi.fn(), masks }
})
vi.mock('@/presentation/environments/sceneryBitmapArt', async original => ({
  ...await original<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  getSceneryBitmap: vi.fn((frame: string, night: boolean) => ({ frame, night })),
  districtSheet: (night: boolean) => night ? nightSheet : daySheet,
}))
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context: {
    drawImage: draw, fillRect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
    translate: vi.fn(), rotate: vi.fn(), ellipse: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createLinearGradient: () => {
      const stops: [number, string][] = []
      masks.push(stops)
      return { addColorStop: (at: number, color: string) => stops.push([at, color]) }
    },
  } }),
}))
vi.mock('@/presentation/environments/grassPaintMaterials', () => ({ environmentPaintMaterial: vi.fn(() => ({ width: 1024 })) }))
vi.mock('@/presentation/environments/zoneArtMaterials', () => ({ softArtShadow: vi.fn() }))

describe('Cityscape building sheets', () => {
  it.each([false, true])('samples the correct 16 cells in the night=%s sheet and fits the stamp', night => {
    const { context } = createArtCanvas(288)
    draw.mockClear()
    for (const feature of ['old-town-block', 'downtown-block', 'freight-block'] as const) {
      const count = feature === 'old-town-block' ? 8 : 4
      for (let style = 0; style < count; style++) drawDistrict(context, feature, style, night)
      expect(() => drawDistrict(context, feature, count, night)).toThrow('Unknown district building')
    }
    const buildings = draw.mock.calls.filter(([image]) => image === districtSheet(night))
    expect(buildings).toHaveLength(16)
    for (const [index, args] of buildings.entries()) {
      expect(args.slice(0, 5)).toEqual([districtSheet(night), index % 4 * 256, Math.floor(index / 4) * 256, 256, 256])
      const [, , , , , x, y, width, height] = args
      expect(x + width / 2).toBe(0)
      expect(y).toBeGreaterThan(-75)
      expect(y + height).toBeLessThanOrEqual(33)
    }
  })

  it.each([
    ['old-town-block', 1, true], ['downtown-block', 0, true], ['freight-block', 2, false],
  ] as const)('uses the matching paving and planting for %s', (feature, tile, planted) => {
    const { context } = createArtCanvas(288)
    vi.clearAllMocks()
    drawDistrict(context, feature, 1, true)
    expect(environmentPaintMaterial).toHaveBeenCalledExactlyOnceWith(tile, false, 'cityscape')
    const calls = vi.mocked(getSceneryBitmap).mock.calls
    expect(calls.length > 0).toBe(planted)
    expect(calls.every(([, dark]) => dark)).toBe(true)
    expect(draw.mock.calls.at(-1)?.[0]).toBe(districtSheet(true))
    const first = draw.mock.calls.slice()
    draw.mockClear()
    drawDistrict(context, feature, 1, true)
    expect(draw.mock.calls).toEqual(first)
  })

  it('fades the pavement at all four edges without masking the building', () => {
    const { context } = createArtCanvas(288)
    masks.length = 0
    drawDistrict(context, 'old-town-block', 0, false)
    expect(masks).toHaveLength(2)
    for (const stops of masks) {
      expect(stops[0]).toEqual([0, 'rgba(0,0,0,0)'])
      expect(stops.at(-1)).toEqual([1, 'rgba(0,0,0,0)'])
      expect(stops.some(([, color]) => color === '#000')).toBe(true)
    }
    expect(context.globalCompositeOperation).toBe('source-over')
  })

  it.each([
    ['old-town-block', '#ffac4cbc', 1],
    ['downtown-block', '#64c9ffa6', 2],
    ['freight-block', '#ff9e38a1', 2],
  ] as const)('bakes the %s entrance lights into the night stamp only', (feature, spill, count) => {
    const { context } = createArtCanvas(288)
    const colors: string[] = []
    const radial = vi.mocked(context.createRadialGradient)
    radial.mockImplementation(() => ({ addColorStop: (_at, color) => colors.push(color) }))
    drawDistrict(context, feature, 1, false)
    expect(colors).toHaveLength(0)
    drawDistrict(context, feature, 1, true)
    expect(colors.filter(color => color === spill)).toHaveLength(count)
    expect(colors.at(-1)).toMatch(/00$/)
  })

  it('limits cafe terraces to the shop, courtyard and terrace variants', () => {
    const { context } = createArtCanvas(288)
    const terraces: number[] = []
    for (let i = 0; i < 8; i++) {
      vi.clearAllMocks()
      drawDistrict(context, 'old-town-block', i, false)
      if (vi.mocked(context.rotate).mock.calls.length) terraces.push(i)
    }
    expect(terraces).toEqual([0, 4, 5])
  })

  it('lights actual panes and leaves equally amber masonry and roof tiles in shadow', () => {
    const width = 1024
    const data = new Uint8ClampedArray(width * width * 4)
    const offset = (x: number, y: number) => (y * width + x) * 4
    const window = offset(412, 147)
    const wall = offset(433, 150)
    const tile = offset(586, 326)
    const glass = offset(344, 599)
    for (const index of [window, wall, tile]) data.set([240, 179, 56, 211], index)
    data.set([106, 181, 222, 255], glass)
    lightDistrictWindows({ data, width })
    expect(data[window]).toBeGreaterThan(230)
    expect(data[window + 3]).toBe(211)
    expect(data[wall]).toBeLessThan(100)
    expect(data[tile]).toBeLessThan(100)
    expect(data[glass]).toBeGreaterThan(200)
    expect(data[glass + 3]).toBe(255)
    expect(data[offset(414, 148) + 3]).toBe(0)
  })
})
