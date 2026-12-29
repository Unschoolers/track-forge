import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DESERT_FEATURES } from '@/presentation/environments/desert/catalog'
import { desertHabitat } from '@/presentation/environments/desert/habitat'
import { drawResortRoof } from '@/presentation/environments/desert/resortRoofs'
import { drawDesertLotRelief } from '@/presentation/environments/desert/lotRelief'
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
  vi.stubGlobal('Path2D', class { roundRect = vi.fn() })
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
  desertHabitat(art.context, feature, 0, false, art.canvas)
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
