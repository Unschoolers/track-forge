import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { ROAD_GEOMETRY } from '@/domain/config'
import { MAX_ZONE_DENSITY, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { drawBlockGround } from '@/presentation/environments/blockGround'
import { CITY_WALK_WIDTH } from '@/presentation/environments/streetFrontages'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { drawCargoStacks } from '@/presentation/environments/cityscape/containers'
import { drawHouseRoofs } from '@/presentation/environments/cityscape/houseRoofs'
import { drawDistrict, drawDistrictBase, drawDistrictBody } from '@/presentation/environments/districtArt'
import { DISTRICT_CELL } from '@/presentation/environments/districtCatalog'
import { districtRoof, lightDistrictWindows } from '@/presentation/environments/districtSheet'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { environmentPaintMaterial } from '@/presentation/environments/grassPaintMaterials'
import { raisedCutout } from '@/presentation/environments/raisedCutout'
import { drawZonePlantingAccent } from '@/presentation/environments/zoneArtPlanting'
import { drawCityDetail } from '@/presentation/environments/zoneArtCity'
import { planZones } from '@/presentation/environments/zonePlacement'

const { cell, mix, draw, masks } = vi.hoisted(() => {
  const cell = {}
  const masks: [number, string][][] = []
  return { cell, mix: vi.fn(() => cell), draw: vi.fn(), masks }
})
vi.mock('@/presentation/environments/districtPaint', async original => ({
  ...await original<typeof import('@/presentation/environments/districtPaint')>(), mixDistrictCell: mix,
}))
vi.mock('@/presentation/environments/zoneArtPlanting', () => ({ drawZonePlantingAccent: vi.fn() }))
vi.mock('@/presentation/environments/raisedCutout', { spy: true })
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context: {
    drawImage: draw, scale: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
    translate: vi.fn(), rotate: vi.fn(), ellipse: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(),
    roundRect: vi.fn(), clip: vi.fn(), getTransform: () => ({ a: 1, b: 0 }),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createLinearGradient: () => {
      const stops: [number, string][] = []
      masks.push(stops)
      return { addColorStop: (at: number, color: string) => stops.push([at, color]) }
    },
  } }),
}))
vi.mock('@/presentation/environments/grassPaintMaterials', () => ({ environmentPaintMaterial: vi.fn(() => ({ width: 1024, height: 1024 })) }))
vi.mock('@/presentation/environments/zoneArtMaterials', () => ({ softArtShadow: vi.fn() }))

describe('Cityscape building sheets', () => {
  beforeAll(() => vi.stubGlobal('Path2D', class { roundRect = vi.fn() }))
  afterAll(() => vi.unstubAllGlobals())

  it.each(['old-town-block', 'downtown-block', 'freight-block'] as const)('separates %s paving from the roof that covers ground cars', feature => {
    const { context } = createArtCanvas(192)
    for (const night of [false, true]) {
      vi.clearAllMocks()
      drawDistrictBase(context, feature, 1, night, 2)
      expect(environmentPaintMaterial).toHaveBeenCalled()
      expect(mix).not.toHaveBeenCalled()
      vi.clearAllMocks()
      drawDistrictBody(context, feature, 1, { night, finish: 2, moving: false })
      expect(mix).toHaveBeenCalledExactlyOnceWith(feature, 1, 2, night)
      expect(environmentPaintMaterial).not.toHaveBeenCalled()
    }
  })

  it.each([false, true])('samples all 32 local cells and fits the stamp for night=%s', night => {
    const { context } = createArtCanvas(288)
    vi.clearAllMocks()
    for (const [feature, count] of [['old-town-block', 12], ['downtown-block', 8], ['freight-block', 12]] as const) {
      const finishes = Array.from({ length: count }, (_, variant) => variant % 6)
      const first = mix.mock.calls.length
      for (const [variant, finish] of finishes.entries()) drawDistrict(context, feature, variant, night, finish)
      expect(() => drawDistrict(context, feature, count, night)).toThrow('Unknown district building')
      expect(mix.mock.calls.slice(first)).toEqual(finishes.map((finish, variant) => [feature, variant, finish, night]))
    }
    const buildings = draw.mock.calls.filter(([image]) => image === cell)
    expect(buildings).toHaveLength(32)
    for (const args of buildings) {
      expect(args).toHaveLength(5)
      const [, x, y, width, height] = args
      expect(width).toBe(height)
      expect(Math.abs(x + width / 2)).toBeLessThanOrEqual(11)
      expect(y).toBeGreaterThan(-75)
      expect(y + height).toBeLessThanOrEqual(33)
    }
  })

  it.each([
    ['old-town-block', 1, true], ['downtown-block', 0, true], ['freight-block', 0, false],
  ] as const)('uses the matching paving and planting for %s', (feature, tile, planted) => {
    const { context } = createArtCanvas(288)
    vi.clearAllMocks()
    drawDistrict(context, feature, 1, true)
    expect(environmentPaintMaterial).toHaveBeenCalledExactlyOnceWith(tile, false, 'cityscape')
    const calls = vi.mocked(drawZonePlantingAccent).mock.calls
    expect(calls.length > 0).toBe(planted)
    expect(calls.every(([, , dark]) => dark)).toBe(true)
    expect(mix).toHaveBeenCalledExactlyOnceWith(feature, 1, 0, true)
    expect(draw.mock.calls.at(-1)?.[0]).toBe(cell)
    const first = draw.mock.calls.slice()
    draw.mockClear()
    drawDistrict(context, feature, 1, true)
    expect(draw.mock.calls).toEqual(first)
  })

  it.each(['city-bench', 'city-festival'] as const)('draws the four baked %s designs by day and night', feature => {
    const { context } = createArtCanvas(144)
    vi.clearAllMocks()
    for (const night of [false, true]) {
      for (let variant = 0; variant < 4; variant++) drawCityDetail(context, feature, variant, night, 0)
    }
    expect(mix.mock.calls).toEqual([false, true].flatMap(night =>
      Array.from({ length: 4 }, (_, variant) => [feature, variant, 0, night])))
    expect(draw.mock.calls.filter(([image]) => image === cell)).toHaveLength(8)
  })

  it.each([
    ['old-town-block', 4], ['downtown-block', 5], ['freight-block', 1],
  ] as const)('layers the raised %s fittings over the existing roof in both light settings', (feature, variant) => {
    const { context } = createArtCanvas(192)
    for (const night of [false, true]) {
      vi.clearAllMocks()
      drawDistrict(context, feature, variant, night)
      const atlas = draw.mock.calls.findIndex(([image]) => image === cell)
      const projected = vi.mocked(raisedCutout)
      expect(atlas).toBeGreaterThanOrEqual(0)
      expect(projected).toHaveBeenCalled()
      expect(projected.mock.invocationCallOrder[0]).toBeGreaterThan(requireFixture(draw.mock.invocationCallOrder[atlas]))
      expect(projected.mock.calls.every(([, height, dark]) => height > 0 && dark === night)).toBe(true)
    }
  })

  it.each(['city-bench', 'city-festival'] as const)('paints the %s pad before casting its existing cutout shadow', feature => {
    const { context } = createArtCanvas(144)
    vi.clearAllMocks()
    drawCityDetail(context, feature, 0, true, 0)
    const atlas = requireFixture(draw.mock.invocationCallOrder[0])
    const ground = feature === 'city-bench' ? vi.mocked(context.roundRect) : vi.mocked(context.fillRect)
    expect(ground.mock.invocationCallOrder[0]).toBeLessThan(atlas)
    expect(raisedCutout).toHaveBeenCalledExactlyOnceWith(context, expect.any(Number), true, expect.any(Function))
    expect(vi.mocked(raisedCutout).mock.invocationCallOrder[0]).toBeLessThan(atlas)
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

  it('illuminates manual building skylights without tinting other rows or changing alpha', () => {
    const width = 2048
    const data = new Uint8ClampedArray(width * 512 * 4)
    const offset = (x: number, y: number) => ((y + 256) * width + x) * 4
    const window = offset(117, 65)
    const tile = offset(117, 110)
    const frame = offset(119, 65)
    const glass = offset(1150, 132)
    for (const index of [window, tile, glass]) data.set([50, 101, 139, 211], index)
    data.set([240, 179, 56, 255], frame)
    data.set([89, 96, 144, 255], 0)
    lightDistrictWindows({ data, width })
    expect(data[window]).toBeGreaterThan(230)
    expect(data[window + 3]).toBe(211)
    expect(data[tile]).toBeLessThan(60)
    expect(data[frame]).toBeLessThan(100)
    expect(data[glass + 2]).toBeGreaterThan(180)
    expect(data[glass + 3]).toBe(211)
    expect(data[offset(120, 65) + 3]).toBe(0)
    expect([...data.slice(0, 4)]).toEqual([89, 96, 144, 255])
  })

  it('lights the local skylight and office glass on their 192px district cells', () => {
    const width = DISTRICT_CELL
    const data = new Uint8ClampedArray(width * width * 4)
    const window = localPixel(117, 65)
    const slate = localPixel(117, 110)
    const frame = localPixel(119, 65)
    data.set([50, 101, 139, 211], window)
    data.set([50, 101, 139, 211], slate)
    data.set([240, 179, 56, 255], frame)
    lightDistrictWindows({ data, width }, 'old-town-block', 0)
    expect(data[window]).toBeGreaterThan(230)
    expect(data[window + 3]).toBe(211)
    expect(data[slate]).toBeLessThan(60)
    expect(data[frame]).toBeLessThan(100)
    expect(data[localPixel(120, 65) + 3]).toBe(0)

    const glass = localPixel(126, 132)
    data.fill(0)
    data.set([50, 101, 139, 211], glass)
    lightDistrictWindows({ data, width }, 'downtown-block', 0)
    expect(data[glass + 2]).toBeGreaterThan(180)
    expect(data[glass + 3]).toBe(211)
  })

  it('lights the depot roof strips without lighting painted containers or the truck', () => {
    const width = DISTRICT_CELL
    const data = new Uint8ClampedArray(width * width * 4)
    const spots = [localPixel(80, 84), localPixel(80, 124), localPixel(80, 165)]
    const paint = [localPixel(200, 124), localPixel(80, 145)]
    const lightVariant = (variant: number) => {
      for (const position of [...spots, ...paint]) data.set([50, 101, 139, 255], position)
      lightDistrictWindows({ data, width }, 'freight-block', variant)
    }
    lightVariant(1)
    for (const position of spots) expect(data[position]).toBeGreaterThan(230)
    for (const position of paint) expect(data[position]).toBeLessThan(60)
    for (const variant of [0, 2]) {
      lightVariant(variant)
      for (const position of spots) expect(data[position]).toBeLessThan(60)
    }
  })

  it('reserves the oval cast shadow for the glass atrium in the local atlas', () => {
    const { context } = createArtCanvas(288)
    const item = { kind: 'city-downtown', feature: 'downtown-block', angle: 0, size: 100, x: 0, y: 0, phase: 0, variant: 1 } as const
    drawBlockGround(context, item, false)
    expect(context.ellipse).toHaveBeenCalled()
    vi.clearAllMocks()
    drawBlockGround(context, { ...item, kind: 'city-industrial', feature: 'freight-block', variant: 9 }, false)
    drawBlockGround(context, { ...item, kind: 'city-old-town', feature: 'old-town-block', variant: 9 }, false)
    expect(context.ellipse).not.toHaveBeenCalled()
  })

  it.each([
    ['city-old-town', 'old-town-block', true],
    ['city-downtown', 'downtown-block', true],
    ['city-industrial', 'freight-block', false],
  ] as const)('connects only front-row residential and office lots in %s to the curb', (kind, feature, paved) => {
    const geometry = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: -900, y: 0, surface: 'street' }, { x: 900, y: 0, surface: 'street' }],
      terrain: { cellSize: ZONE_CELL_SIZE, cells: [] },
    })
    const cells = Array.from({ length: 16 * 32 }, (_, i) => ({
      x: i % 32 - 16, y: Math.floor(i / 32), kind, seed: 73, density: MAX_ZONE_DENSITY,
    }))
    const blocks = planZones(cells, geometry, [], [], 'cityscape').filter(item => item.feature === feature)
    const front = blocks.filter(item => item.y < 200)
    const back = blocks.filter(item => item.y > 200)
    expect(front.length).toBeGreaterThan(0)
    expect(back.length).toBeGreaterThan(0)
    expect(back.every(item => item.curbAccess === undefined)).toBe(true)
    const curbBack = ROAD_GEOMETRY.edgeWidth / 2 + CITY_WALK_WIDTH
    for (const block of front) {
      if (paved) {
        const end = block.y - requireFixture(block.curbAccess) * block.size / 100
        expect(end).toBeLessThan(curbBack)
        expect(end).toBeGreaterThan(curbBack - 3)
      } else expect(block.curbAccess).toBeUndefined()
    }
  })

  it('starts the curb approach at the offset house steps and extends the side drive separately', () => {
    const { context } = createArtCanvas(288)
    drawBlockGround(context, {
      kind: 'city-old-town', feature: 'old-town-block', angle: 0, size: 100, x: 0, y: 0,
      phase: 0, variant: 3, bend: .2, curbAccess: 67,
    }, false)
    expect(vi.mocked(context.moveTo).mock.calls.slice(0, 2)).toEqual([[-21, 30], [18, 27]])
    const approachEdge = vi.mocked(context.lineTo).mock.calls.slice(0, 8)
    expect(approachEdge).toContainEqual([44, 73])
    expect(approachEdge).not.toContainEqual([44, 67])
  })

  it('lights the new upper pane only when the original home is occupied at night', () => {
    const { context } = createArtCanvas(192)
    const painted: string[] = []
    vi.mocked(context.fillRect).mockImplementation(() => { painted.push(String(context.fillStyle)) })
    for (const [finish, night, illuminated] of [[0, false, false], [0, true, true], [4, true, false]] as const) {
      painted.length = 0
      drawHouseRoofs(context, 1, finish, night)
      expect(painted.includes('#ffbf59')).toBe(illuminated)
    }
  })

  it('adds stacked cargo only to container yards and keeps the tank, truck and boat lots clear', () => {
    const { context } = createArtCanvas(192)
    for (let variant = 0; variant < 12; variant++) {
      vi.clearAllMocks()
      drawCargoStacks(context, variant, false)
      const stack = [0, 2, 11].includes(variant)
      expect(vi.mocked(raisedCutout).mock.calls.length > 1).toBe(stack)
      expect(vi.mocked(context.fillRect).mock.calls.length > 0).toBe(stack)
      expect(vi.mocked(context.save).mock.calls.length).toBe(vi.mocked(context.restore).mock.calls.length)
    }
  })

  it('keeps the dark house window, entry and lantern off together', () => {
    const { context } = createArtCanvas(288)
    const home = { kind: 'city-old-town', feature: 'old-town-block', angle: 0, size: 100, x: 0, y: 0, phase: 0, variant: 1, finish: 4 } as const
    const colors: string[] = []
    vi.mocked(context.createRadialGradient).mockImplementation(() => ({ addColorStop: (_at, color) => colors.push(color) }))
    drawBlockGround(context, home, true)
    drawDistrict(context, home.feature, home.variant, true, home.finish)
    expect(colors).not.toContain('#ffb259cc')
    expect(colors).not.toContain('#ffac4cbc')
    const data = new Uint8ClampedArray(DISTRICT_CELL * DISTRICT_CELL * 4)
    const window = localPixel(78, 109)
    data.set([50, 101, 139, 211], window)
    const lit = data.slice()
    lightDistrictWindows({ data, width: DISTRICT_CELL }, home.feature, home.variant, false)
    lightDistrictWindows({ data: lit, width: DISTRICT_CELL }, home.feature, home.variant)
    expect(lit[window]).toBeGreaterThan(230)
    expect(data[window]).toBeLessThan(60)
    expect(data[window + 3]).toBe(211)
  })

  it('bakes complementary tower neon with matching street spill and leaves the helipad clear', () => {
    const { context } = createArtCanvas(288)
    const item = { kind: 'city-downtown', feature: 'downtown-block', angle: 0, size: 100, x: 0, y: 0, phase: 0, variant: 4 } as const
    let colors: string[] = []
    vi.mocked(context.stroke).mockImplementation(() => { colors.push(String(context.strokeStyle)) })
    vi.mocked(context.createRadialGradient).mockImplementation(() => ({ addColorStop: (_at, color) => colors.push(color) }))
    for (const finish of [0, 1]) {
      const tint = finish ? '#0aeaff' : '#ff1879'
      colors = []
      drawDistrict(context, item.feature, item.variant, false, finish)
      drawBlockGround(context, { ...item, finish }, false)
      expect(colors.every(color => !color.startsWith(tint))).toBe(true)
      drawDistrict(context, item.feature, item.variant, true, finish)
      expect(colors).toContain(`${tint}d9`)
      drawBlockGround(context, { ...item, finish }, true)
      expect(colors).toContain(`${tint}dc`)
    }
    colors = []
    drawDistrict(context, item.feature, 2, true, 0)
    expect(colors).not.toContain('#fffaff')
  })

  it('puts gate lights at open and mixed industrial ends only, with a crossing at the shared edge', () => {
    const { context } = createArtCanvas(288)
    const item = { kind: 'city-industrial', feature: 'freight-block', angle: 0, size: 100, x: 0, y: 0, phase: 0, variant: 0 } as const
    const colors: string[] = []
    vi.mocked(context.stroke).mockImplementation(() => { colors.push(String(context.strokeStyle)) })
    vi.mocked(context.createRadialGradient).mockImplementation(() => ({ addColorStop: (_at, color) => colors.push(color) }))
    drawBlockGround(context, item, false)
    expect(colors).not.toContain('#ff3446c9')
    const frontage = { leftNeighbor: 'freight-block', rightNeighbor: 'old-town-block' } as const
    drawBlockGround(context, { ...item, frontage }, true)
    expect(colors).not.toContain('#ff3446c9')
    expect(colors).toContain('#24f5bdc9')
    expect(colors).toContain('#8974559e')
    colors.length = 0
    drawBlockGround(context, item, true)
    expect(colors).toContain('#ff3446c9')
    expect(colors).not.toContain('#8974559e')
  })

  it.each([0, .64, Math.PI, 4.5])('rotates the footprint but keeps the sun direction at %s radians', angle => {
    const { context } = createArtCanvas(288)
    const item = { feature: 'downtown-block', kind: 'city-downtown', angle, size: 100, x: 0, y: 0, phase: 0, variant: 2 } as const
    drawBlockGround(context, item, false)
    const lines = vi.mocked(context.lineTo).mock.calls.slice(-10, -8)
    const [x, y] = requireFixture(lines[0])
    const [endX, endY] = requireFixture(lines[1])
    const dx = endX - x
    const dy = endY - y
    const tower = districtRoof(item.feature, item.variant)
    expect(tower.height).toBeGreaterThan(districtRoof('old-town-block', 0).height)
    const expected = projectSunShadow({ x: 0, y: 0 }, tower.height)
    expect(dx * Math.cos(angle) - dy * Math.sin(angle)).toBeCloseTo(expected.x)
    expect(dx * Math.sin(angle) + dy * Math.cos(angle)).toBeCloseTo(expected.y)
  })
})

function localPixel(x: number, y: number): number {
  const scale = DISTRICT_CELL / 256
  return (Math.round(y * scale) * DISTRICT_CELL + Math.round(x * scale)) * 4
}
