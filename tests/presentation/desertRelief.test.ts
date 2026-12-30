import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DESERT_FEATURES } from '@/presentation/environments/desert/catalog'
import { desertHabitat } from '@/presentation/environments/desert/habitat'
import { drawResortRoof } from '@/presentation/environments/desert/resortRoofs'
import { drawDesertLotRelief, drawDesertLotWalls, drawDesertLotRoof } from '@/presentation/environments/desert/lotRelief'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'

const { context, raised } = vi.hoisted(() => {
  const gradient = () => ({ addColorStop: vi.fn() })
  const context = {
    createLinearGradient: gradient, createRadialGradient: gradient,
    save: vi.fn(), restore: vi.fn(), rotate: vi.fn(), translate: vi.fn(), scale: vi.fn(),
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(),
    ellipse: vi.fn(), arc: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    fill: vi.fn<(path?: Path2D) => void>(), clip: vi.fn<(path: Path2D) => void>(), drawImage: vi.fn(),
  }
  const raised = vi.fn((_ctx: CanvasRenderingContext2D, _lift: number, _night: boolean, paint: () => void) => paint())
  return { context, raised }
})

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: () => ({ context, canvas: {} }),
}))
vi.mock('@/presentation/environments/raisedCutout', () => ({ raisedCutout: raised }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('Path2D', class {
    roundRect = vi.fn()
    moveTo = vi.fn()
    lineTo = vi.fn()
    closePath = vi.fn()
  })
})
afterEach(() => vi.unstubAllGlobals())

it.each(['roadhouse', 'frontier', 'hangar', 'paddock'] as const)(
  'casts each %s relief surface from the outline that contains its authored finish', feature => {
    const art = createArtCanvas(256)
    for (let variant = 0; variant < DESERT_FEATURES[feature].count; variant++) {
      vi.clearAllMocks()
      drawDesertLotRelief(art.context, feature, variant, true, art.canvas)
      const silhouettes = context.fill.mock.calls
      expect(silhouettes.length).toBeGreaterThan(0)
      expect(context.clip.mock.calls).toEqual(silhouettes)
      expect(context.drawImage.mock.calls).toEqual(silhouettes.map(() => [art.canvas, 0, 0]))
      for (const [, lift, night] of raised.mock.calls) {
        expect(lift).toBeGreaterThan(0)
        expect(night).toBe(true)
      }
    }
  },
)

it.each(['mesa', 'palm'] as const)('projects distinct levels from the authored %s cutout', feature => {
  const art = createArtCanvas(256)
  desertHabitat(art.context, feature, 0, false, { image: art.canvas, layer: 'full' })
  const lifts = raised.mock.calls.map(([, lift]) => lift)
  const firstLift = lifts[0]
  expect(firstLift).toBeGreaterThan(0)
  expect(Math.max(...lifts)).toBeGreaterThan(firstLift ?? 0)
  expect(raised.mock.calls.every(([, , night]) => !night)).toBe(true)
  expect(context.drawImage.mock.calls.every(([image]) => image === art.canvas)).toBe(true)
})

it.each([false, true])('builds all eight casino roofs over the base without resampling it, night=%s', night => {
  const art = createArtCanvas(256)
  for (let variant = 0; variant < DESERT_FEATURES.casino.count; variant++) {
    vi.clearAllMocks()
    drawResortRoof(art.context, variant, night)
    expect(raised.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(raised.mock.calls.every(([, lift, dark]) => lift > 0 && dark === night)).toBe(true)
    expect(context.drawImage).not.toHaveBeenCalled()
    expect(context.save.mock.calls.length).toEqual(context.restore.mock.calls.length)
  }
})

it('keeps mesa ground, shelves and bench below the separately seeded cap and fractures', () => {
  const art = createArtCanvas(256)
  desertHabitat(art.context, 'mesa', 2, false, { image: art.canvas, layer: 'base' })
  const baseTurn = context.rotate.mock.calls[0]?.[0]
  expect(raised.mock.calls.map(([, lift]) => lift)).toEqual([2.4])
  expect(context.drawImage).toHaveBeenCalledTimes(6)
  expect(context.ellipse).toHaveBeenCalled()
  expect(context.stroke).not.toHaveBeenCalled()

  vi.clearAllMocks()
  desertHabitat(art.context, 'mesa', 2, false, { image: art.canvas, layer: 'top' })
  expect(context.rotate.mock.calls[0]?.[0]).toBe(baseTurn)
  expect(raised.mock.calls.map(([, lift]) => lift)).toEqual([4.5])
  expect(context.drawImage).toHaveBeenCalledTimes(1)
  expect(context.stroke).toHaveBeenCalled()
})

it('keeps the small palms and understory below the main canopy and night effects', () => {
  const art = createArtCanvas(256)
  desertHabitat(art.context, 'palm', 3, true, { image: art.canvas, layer: 'base' })
  const baseTurn = context.rotate.mock.calls[0]?.[0]
  expect(raised.mock.calls.map(([, lift]) => lift)).toEqual([4, 5.5])
  expect(context.drawImage).toHaveBeenCalledTimes(2)
  expect(context.ellipse).toHaveBeenCalled()

  vi.clearAllMocks()
  desertHabitat(art.context, 'palm', 3, true, { image: art.canvas, layer: 'top' })
  expect(context.rotate.mock.calls[0]?.[0]).toBe(baseTurn)
  expect(raised.mock.calls.map(([, lift]) => lift)).toEqual([11, 2.6])
  expect(context.drawImage).toHaveBeenCalledTimes(2)
  expect(context.stroke).toHaveBeenCalledTimes(1)
})

it.each(['roadhouse', 'frontier', 'hangar', 'paddock'] as const)(
  'draws %s supports as raised, filled footprints without sampling roof art', feature => {
    const art = createArtCanvas(256)
    for (let variant = 0; variant < DESERT_FEATURES[feature].count; variant++) {
      vi.clearAllMocks()
      drawDesertLotWalls(art.context, feature, variant, true)
      expect(raised).toHaveBeenCalled()
      expect(context.fill).toHaveBeenCalled()
      expect(context.stroke).toHaveBeenCalled()
      expect(context.drawImage).not.toHaveBeenCalled()
      expect(context.save.mock.calls.length).toBe(context.restore.mock.calls.length)
    }
  },
)

it.each(['roadhouse', 'frontier', 'hangar', 'paddock'] as const)(
  'draws %s roof texture and edge without supports or guy lines', feature => {
    const art = createArtCanvas(256)
    for (let variant = 0; variant < DESERT_FEATURES[feature].count; variant++) {
      vi.clearAllMocks()
      drawDesertLotRoof(art.context, feature, variant, false, art.canvas)
      expect(context.drawImage).toHaveBeenCalled()
      expect(context.drawImage.mock.calls.every(([image, x, y]) => image === art.canvas && x === 0 && y === 0)).toBe(true)
      expect(context.fillRect).not.toHaveBeenCalled()
      expect(context.save.mock.calls.length).toBe(context.restore.mock.calls.length)
    }
  },
)
