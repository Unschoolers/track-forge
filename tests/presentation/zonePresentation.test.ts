import { describe, expect, it, vi } from 'vitest'
import { TAU } from '@/domain/config'
import { asTrackId } from '@/domain/model'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { DESERT_FEATURES, isDesertFeature } from '@/presentation/environments/desert/catalog'
import { DISTRICT_COUNTS } from '@/presentation/environments/districtCatalog'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { createFlyoverZones, prepareSceneryZones } from '@/presentation/environments/zonePresentation'
import { createZoneStamp, flyoverPaving, zoneSpriteRotation, zoneStampBitmapCells } from '@/presentation/environments/zoneStamps'
import { drawBroadleaf } from '@/presentation/environments/meadow/woodlandCrown'
import { zonePlantingProfile } from '@/presentation/environments/zonePlantingProfiles'
import { BROADLEAF_ATLAS, SCENERY_SPRITE_SIZE, bedroomZoneBitmap, getSceneryBitmap } from '@/presentation/environments/sceneryBitmapArt'
import { drawZoneArt } from '@/presentation/environments/zoneArt'
import { drawZonePlanting } from '@/presentation/environments/zoneArtPlanting'
import { drawZoneBoulder, drawZoneLog } from '@/presentation/environments/zoneArtMeadowDetails'
import { drawZoneToy } from '@/presentation/environments/kidsRoom/zoneToyArt'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { requireFixture } from '../fixtures/requireFixture'

const { context, art, bedroomArt, woodland, broadleaf } = vi.hoisted(() => {
  const gradient = { addColorStop: vi.fn() }
  const context = {
    getTransform: () => ({ a: 1, b: 0 }), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), save: vi.fn(), restore: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), stroke: vi.fn(),
    beginPath: vi.fn(), ellipse: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), drawImage: vi.fn(),
    createRadialGradient: () => gradient, createLinearGradient: () => gradient,
  }
  return { context, woodland: {}, broadleaf: {}, art: vi.fn(() => ({})), bedroomArt: vi.fn(() => ({})) }
})

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: (width: number) => ({ canvas: { width, height: width }, context }),
}))
vi.mock('@/presentation/environments/meadow/planting', async original => ({
  ...await original<typeof import('@/presentation/environments/meadow/planting')>(), drawRushBed: vi.fn(),
}))
vi.mock('@/presentation/environments/zoneArt', () => ({ drawZoneArt: vi.fn() }))
vi.mock('@/presentation/environments/zoneArtPlanting', () => ({ drawZonePlanting: vi.fn() }))
vi.mock('@/presentation/environments/zoneArtMeadowDetails', () => ({ drawZoneBoulder: vi.fn(), drawZoneLog: vi.fn() }))
vi.mock('@/presentation/environments/kidsRoom/zoneToyArt', () => ({ drawZoneToy: vi.fn() }))
vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>(), getSceneryBitmap: art, bedroomZoneBitmap: bedroomArt, woodlandSheet: (atlas?: typeof BROADLEAF_ATLAS) => atlas?.id === 'broadleaf' ? broadleaf : woodland,
}))

const track = createStarterTrack(asTrackId('zone-review'), 1)
const geometry = buildTrackGeometry(track)
const cells = Array.from({ length: 64 }, (_, index) => ({
  x: 20 + index % 8, y: Math.floor(index / 8), density: 100, seed: 5, kind: 'rocky' as const,
}))

// Keep this list exhaustive. New art must join the normal-map audit or supply analytic relief.
const coverage = {
  'wash-station': 'analytic', 'blanket-fort': 'analytic', 'brick-tower': 'analytic', 'art-pad': 'analytic',
  'toy-depot': 'analytic', 'bed-frame': 'analytic', 'toy-stand': 'analytic',
  casino: 'desert', frontier: 'desert', hangar: 'desert', roadhouse: 'desert', paddock: 'desert', mesa: 'desert', palm: 'desert',
  cow: 'analytic', 'hay-bale': 'analytic', 'fruit-tree': 'analytic', cottage: 'districts',
  market: 'analytic', farmstead: 'analytic', hedgerow: 'woodland',
  pine: 'woodland', birch: 'woodland', outcrop: 'woodland',
  tree: 'planting', flowers: 'planting', log: 'log', shrub: 'planting', boulder: 'boulder',
  lilies: 'analytic', reeds: 'analytic', stones: 'analytic', crowd: 'analytic',
  'old-town-block': 'districts', 'downtown-block': 'districts', 'freight-block': 'districts',
  'city-marina': 'analytic', 'city-bench': 'districts', 'city-festival': 'districts',
  'kids-sock': 'bedroom', 'kids-bricks': 'bedroom', 'kids-pillow': 'bedroom', 'kids-yarn': 'bedroom',
  'kids-teddy': 'bedroom', 'kids-blocks': 'toy', 'kids-dinosaur': 'toy',
  'kids-crayons': 'toy', 'kids-book': 'toy', 'kids-top': 'toy',
} as const satisfies Record<ZoneItem['feature'], 'desert' | 'planting' | 'boulder' | 'log' | 'districts' | 'woodland' | 'analytic' | 'bedroom' | 'toy'>
const variantCounts: Partial<Record<ZoneItem['feature'], number>> = { ...DISTRICT_COUNTS, cottage: 8 }

function checkLighting(feature: ZoneItem['feature'], kind: ZoneKind, variant: number): void {
  const request = { kind, feature, variant, angle: 0 }
  const type = coverage[feature]
  vi.clearAllMocks()
  const day = createZoneStamp(request, false, 0)
  expect(createZoneStamp(request, false, 0)).toBe(day)
  expect(createZoneStamp(request, true, 0)).not.toBe(day)
  expect(getSceneryBitmap).not.toHaveBeenCalled()
  if (type === 'analytic' || type === 'districts' || type === 'woodland' || type === 'desert') {
    expect(drawZoneArt).toHaveBeenNthCalledWith(1, context, { feature, variant, finish: 0 }, 0, false)
    expect(drawZoneArt).toHaveBeenNthCalledWith(2, context, { feature, variant, finish: 0 }, 0, true)
    return
  }
  if (type === 'bedroom') {
    expect(bedroomZoneBitmap).toHaveBeenNthCalledWith(1, feature, variant + 1, false, 0)
    expect(bedroomZoneBitmap).toHaveBeenNthCalledWith(2, feature, variant + 1, true, 0)
    expect(drawZoneArt).not.toHaveBeenCalled()
    return
  }
  const painters = { planting: drawZonePlanting, log: drawZoneLog, boulder: drawZoneBoulder, toy: drawZoneToy }
  expect(painters[type]).toHaveBeenNthCalledWith(1, context, type === 'boulder' ? variant : request, false, 0)
  expect(painters[type]).toHaveBeenNthCalledWith(2, context, type === 'boulder' ? variant : request, true, 0)
  expect(drawZoneArt).not.toHaveBeenCalled()
  expect(bedroomZoneBitmap).not.toHaveBeenCalled()
}

describe('zone presentation contracts', () => {
  it('binds every zone variant to audited relief in daylight and at night', () => {
    const features = Object.keys(coverage).filter((feature): feature is ZoneItem['feature'] => feature in coverage)
    for (const feature of features) {
      const variants = isDesertFeature(feature) ? DESERT_FEATURES[feature].count : variantCounts[feature] ?? 4
      for (let variant = 0; variant < variants; variant++) checkLighting(feature, 'forest', variant)
    }
    checkLighting('flowers', 'dark-forest', 3)
  })

  it.each([false, true])('keeps a detailed, independent upper crown above shaded park boughs at night=%s', night => {
    const art = createArtCanvas(288)
    const profile = zonePlantingProfile('city-park')
    for (let variant = 0; variant < BROADLEAF_ATLAS.columns; variant++) {
      vi.clearAllMocks()
      drawBroadleaf(art.context, variant, profile, night, { turn: 0 })
      const draws = context.drawImage.mock.calls
      expect(draws[0]?.[0]).toBe(woodland)
      const x = variant * SCENERY_SPRITE_SIZE
      expect(draws.at(-1)?.slice(0, 5)).toEqual([broadleaf, x, 0, SCENERY_SPRITE_SIZE, SCENERY_SPRITE_SIZE])
      expect(zoneStampBitmapCells('tree')).toContainEqual({ atlas: BROADLEAF_ATLAS, x, y: 0 })
      expect(getSceneryBitmap).not.toHaveBeenCalled()
    }
  })

  it.each(['tree', 'pine', 'birch', 'shrub'] as const)('bakes overlapping woodland cutouts once per Dark Forest %s and exposure', feature => {
    const item = { feature, kind: 'dark-forest', variant: 3, angle: 0 } as const
    for (const night of [false, true]) {
      vi.clearAllMocks()
      const stamp = createZoneStamp(item, night, 0)
      const layers = context.drawImage.mock.calls
      expect(layers.length).toBeGreaterThanOrEqual(5)
      const cells = zoneStampBitmapCells(feature)
      for (const [image, x, y] of layers) {
        expect(image).toBe(woodland)
        expect(cells).toContainEqual(expect.objectContaining({ x, y }))
      }
      expect(drawZonePlanting).not.toHaveBeenCalled()
      expect(getSceneryBitmap).not.toHaveBeenCalled()
      context.drawImage.mockClear()
      expect(createZoneStamp(item, night, 0)).toBe(stamp)
      expect(context.drawImage).not.toHaveBeenCalled()
    }
  })

  it.each(['tree', 'pine', 'birch', 'shrub'] as const)('keeps Dark Forest %s sunlight fixed while rotating branches', feature => {
    const turn = TAU / 16
    const item = { feature, kind: 'dark-forest', variant: 2, angle: turn } as const
    expect(zoneSpriteRotation(item)).toBe(0)
    vi.clearAllMocks()
    const rotated = createZoneStamp(item, false, 0)
    expect(context.rotate).toHaveBeenCalledWith(turn)
    expect(context.rotate).toHaveBeenCalledWith(-turn)
    expect(createZoneStamp({ ...item, angle: turn + .01 }, false, 0)).toBe(rotated)
    expect(createZoneStamp({ ...item, angle: 0 }, false, 0)).not.toBe(rotated)
  })

  it('shares textured block stamps across headings and rotates them in world space', () => {
    const block = { kind: 'city-old-town', feature: 'old-town-block', variant: 5 } as const
    vi.clearAllMocks()
    const front = createZoneStamp({ ...block, angle: 0 }, false, 0)
    const rear = { ...block, angle: TAU / 2 }
    expect(createZoneStamp(rear, false, 0)).toBe(front)
    expect(zoneSpriteRotation(rear)).toBe(rear.angle)
    expect(drawZoneArt).toHaveBeenCalledTimes(1)
    expect(drawZoneArt).toHaveBeenCalledWith(context, { feature: block.feature, variant: block.variant, finish: 0 }, 0, false)
  })

  it('shares regional and desert stamps when their artwork inputs match across zone kinds', () => {
    const casino = { feature: 'casino', variant: 2, angle: 0 } as const
    vi.clearAllMocks()
    const strip = createZoneStamp({ ...casino, kind: 'desert-strip' }, true, 0)
    expect(createZoneStamp({ ...casino, kind: 'desert-route' }, true, 0)).toBe(strip)
    expect(drawZoneArt).toHaveBeenCalledExactlyOnceWith(context, { feature: casino.feature, variant: casino.variant, finish: 0 }, 0, true)
  })

  it.each(['pine', 'birch'] as const)('separates the moonlit %s canopy from regular woodland', feature => {
    const item = { feature, variant: 1, angle: 0 } as const
    const forest = createZoneStamp({ ...item, kind: 'forest' }, true, 0)
    const dark = createZoneStamp({ ...item, kind: 'dark-forest' }, true, 0)
    expect(forest).not.toBe(dark)
    expect(createZoneStamp({ ...item, kind: 'dark-forest' }, true, 0)).toBe(dark)
  })

  it('keeps the planted Meadow bank separate from the bare oasis reeds in both cache orders', () => {
    const reed = { feature: 'reeds', variant: 0, angle: 0 } as const
    for (const night of [false, true]) {
      const marsh = () => createZoneStamp({ ...reed, kind: 'wetlands' }, night, 0)
      const oasis = () => createZoneStamp({ ...reed, kind: 'desert-oasis' }, night, 0)
      const first = night ? marsh() : oasis()
      const second = night ? oasis() : marsh()
      expect(first).not.toBe(second)
      expect(marsh()).toBe(night ? first : second)
      expect(oasis()).toBe(night ? second : first)
    }
  })

  it('keeps tree kind and street context in the baked stamp identity', () => {
    const tree = { feature: 'tree', variant: 2, angle: 0 } as const
    vi.clearAllMocks()
    const oldTown = createZoneStamp({ ...tree, kind: 'city-old-town' }, false, 0)
    const downtown = createZoneStamp({ ...tree, kind: 'city-downtown' }, false, 0)
    const forest = createZoneStamp({ ...tree, kind: 'forest' }, false, 0)
    expect(downtown).not.toBe(oldTown)
    expect(forest).not.toBe(oldTown)
  })

  it('caches each district finish separately and reuses it across headings', () => {
    const block = { kind: 'city-old-town', feature: 'old-town-block', variant: 3, angle: 0, finish: 2 } as const
    vi.clearAllMocks()
    const first = createZoneStamp(block, false, 0)
    const repainted = { ...block, finish: 4 }
    const second = createZoneStamp(repainted, false, 0)
    expect(second).not.toBe(first)
    expect(createZoneStamp({ ...block, angle: TAU / 2 }, false, 0)).toBe(first)
    expect(createZoneStamp({ ...repainted, angle: TAU / 4 }, false, 0)).toBe(second)
    expect(drawZoneArt).toHaveBeenCalledTimes(2)
    expect(drawZoneArt).toHaveBeenNthCalledWith(1, context, { feature: block.feature, variant: block.variant, finish: block.finish }, 0, false)
    expect(drawZoneArt).toHaveBeenNthCalledWith(2, context, { feature: block.feature, variant: block.variant, finish: repainted.finish }, 0, false)
  })

  it('reuses flyover pavement between frames and changes it with the bend or light', () => {
    const item: ZoneItem = {
      kind: 'city-old-town', feature: 'old-town-block', variant: 1, x: 0, y: 0, size: 96, angle: .4, bend: .2, phase: 0,
    }
    const first = flyoverPaving(item, false)
    vi.clearAllMocks()
    expect(flyoverPaving({ ...item, x: 90 }, false)).toBe(first)
    expect(context.moveTo).not.toHaveBeenCalled()
    expect(flyoverPaving({ ...item, bend: -.2 }, false)).not.toBe(first)
    expect(flyoverPaving(item, true)).not.toBe(first)
    expect(flyoverPaving({ ...item, variant: item.variant + 1 }, false)).not.toBe(first)
    const frontage = { right: { x: 52, y: 3, nx: -.08, ny: 1 } }
    const joined = flyoverPaving({ ...item, frontage }, false)
    expect(joined).not.toBe(first)
    expect(flyoverPaving({ ...item, frontage, x: 123 }, false)).toBe(joined)
    const crossing = { ...frontage, rightNeighbor: 'freight-block' } as const
    expect(flyoverPaving({ ...item, frontage: crossing }, false)).not.toBe(joined)
    expect(flyoverPaving({ ...item, finish: 4 }, true)).not.toBe(flyoverPaving(item, true))
  })

  it('selects only the active district layer for editor and flyover', () => {
    const city = cells.map(cell => ({ ...cell, kind: 'city-industrial' as const }))
    const painted = {
      ...track, sceneryZones: cells,
      cityscapeAppearance: { sceneryZones: city },
    }
    const meadow = requireFixture(prepareSceneryZones(painted, geometry)).all()
    const district = requireFixture(prepareSceneryZones({ ...painted, environmentId: 'cityscape' }, geometry)).all()
    expect(meadow.every(item => item.kind === 'rocky')).toBe(true)
    expect(district.length).toBeGreaterThan(0)
    expect(district.every(item => item.kind === 'city-industrial')).toBe(true)
    expect(prepareSceneryZones({ ...painted, environmentId: 'cityscape', cityscapeAppearance: {} }, geometry)).toBeUndefined()
  })

  it('shares a motion frame across arbitrary headings and keeps its rotation in world space', () => {
    const crowd = { feature: 'crowd', kind: 'spectators', variant: 2, angle: 0 } as const
    const facing = { ...crowd, angle: 1.234 }
    const frame = createZoneStamp(crowd, false, 1)
    expect(createZoneStamp(facing, false, 1)).toBe(frame)
    expect(createZoneStamp(facing, false, 2)).not.toBe(frame)
    expect(zoneSpriteRotation(facing)).toBe(facing.angle)
  })

  it('reuses the toy cutout and its world-space shadow across brushes, turns and finishes', () => {
    const item = { feature: 'kids-teddy', kind: 'kids-cozy', variant: 1, finish: 2, angle: 0 } as const
    vi.clearAllMocks()
    const straight = createZoneStamp(item, false, 0)
    const straightShadow = context.translate.mock.calls.at(-1)
    expect(bedroomZoneBitmap).toHaveBeenCalledWith(item.feature, 2, false, 2)
    const turned = { ...item, angle: TAU / 4 }
    vi.clearAllMocks()
    expect(createZoneStamp(turned, false, 0)).not.toBe(straight)
    expect(context.translate.mock.calls.at(-1)).toEqual(straightShadow)
    expect(context.rotate).toHaveBeenCalledWith(turned.angle)
    expect(zoneSpriteRotation(turned)).toBe(0)
    expect(createZoneStamp({ ...item, kind: 'kids-bedtime' }, false, 0)).toBe(straight)
    expect(createZoneStamp({ ...item, finish: 3 }, false, 0)).not.toBe(straight)
    expect(bedroomZoneBitmap).toHaveBeenCalledWith(item.feature, 2, false, 3)
  })

  it('skips old tracks and dormant environments without allocating flyover artwork', () => {
    vi.clearAllMocks()
    expect(createFlyoverZones(track, geometry, false)).toBeUndefined()
    const painted = { ...track, sceneryZones: cells }
    for (const environmentId of ['desert', 'kids-room', 'cityscape'] as const) {
      expect(createFlyoverZones({ ...painted, environmentId }, geometry, true)).toBeUndefined()
    }
    expect(getSceneryBitmap).not.toHaveBeenCalled()
    expect(drawZoneArt).not.toHaveBeenCalled()
    expect(prepareSceneryZones(painted, geometry)?.all()).toEqual(prepareSceneryZones(track, geometry, cells)?.all())
    const painter = requireFixture(createFlyoverZones(painted, geometry, false))
    painter(createArtCanvas(1).context, { centerX: 0, centerY: 0, width: 1, height: 1, zoom: 1, rotation: 0 })
    expect(getSceneryBitmap).not.toHaveBeenCalled()
    expect(drawZoneArt).not.toHaveBeenCalled()
  })

  it('draws the current shared cutout after cache eviction', () => {
    const painted = { ...track, sceneryZones: cells }
    const item = requireFixture(prepareSceneryZones(painted, geometry)?.all()[0])
    const painter = requireFixture(createFlyoverZones(painted, geometry, false))
    const canvas = createArtCanvas(1)
    const view = { centerX: item.x, centerY: item.y, width: 1, height: 1, zoom: 1, rotation: 0 }
    const original = createZoneStamp(item, false, 0)
    context.drawImage.mockClear()
    painter(canvas.context, view)
    expect(context.drawImage.mock.calls.some(([image]) => image === original)).toBe(true)

    // Across four variants and four frames, four distinct baked orientations
    // of the largest cutout push the original past the shared cache budget.
    for (let variant = 0; variant < 4; variant++) {
      for (let frame = 0; frame < 4; frame++) {
        for (const angle of [0, TAU / 4, TAU / 2, -TAU / 4]) {
          createZoneStamp({ kind: 'dark-forest', feature: 'tree', variant, angle }, true, frame)
        }
      }
    }
    const regenerated = createZoneStamp(item, false, 0)
    expect(regenerated).not.toBe(original)
    context.drawImage.mockClear()
    painter(canvas.context, view)
    expect(context.drawImage.mock.calls.some(([image]) => image === regenerated)).toBe(true)
    expect(context.drawImage.mock.calls.some(([image]) => image === original)).toBe(false)
  })
})
