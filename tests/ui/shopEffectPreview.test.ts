// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { PAINT_COLORS } from '@/domain/progression/paintColors'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import { MONSTER_TRUCK_SKIN_ID } from '@/domain/progression/vehicleSkinId'
import { resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'
import { vehicleSkinBounds } from '@/presentation/vehicleBitmapArt'
import { requireFixture } from '../fixtures/requireFixture'

const blue = { car: 'blue', paint: 'factory', finish: 'matte' } as const satisfies ShopAppearance

function carCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 400
  canvas.height = 200
  return canvas
}

function captureArtwork() {
  const streakStops = vi.fn<(fraction: number, value: string) => void>()
  const smokeStops = vi.fn<(fraction: number, value: string) => void>()
  const context = {
    createLinearGradient: vi.fn(() => ({ addColorStop: streakStops })),
    createRadialGradient: vi.fn(() => ({ addColorStop: smokeStops })),
    drawImage: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn<(x: number, y: number) => void>(),
    bezierCurveTo: vi.fn(), stroke: vi.fn(), setLineDash: vi.fn(), fillRect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(), rotate: vi.fn(),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { ...context, canvas: this } as unknown as CanvasRenderingContext2D
  })
  return { context, streakStops, smokeStops }
}

afterEach(() => vi.restoreAllMocks())

it('returns the original artwork for finish and Neon without a trail effect', () => {
  const original = carCanvas()
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  expect(withShopEffectPreview(original, { ...blue, finish: 'chrome', neon: 'blue' })).toBe(original)
  expect(getContext).not.toHaveBeenCalled()
})

it('renders both curved tread trails to the left and composites the untouched car last', () => {
  const { context, streakStops } = captureArtwork()
  const original = carCanvas()
  const composed = withShopEffectPreview(original, { ...blue, streaks: 'gold' })
  const padding = composed.width - original.width
  expect(composed).not.toBe(original)
  expect(padding).toBeGreaterThan(0)
  expect(padding).toBeLessThan(original.width / 2)
  expect(composed.height).toBe(original.height)
  expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(original, padding, 0)
  expect(requireFixture(context.drawImage.mock.invocationCallOrder[0])).toBeGreaterThan(
    requireFixture(context.stroke.mock.invocationCallOrder.at(-1)),
  )
  expect(context.bezierCurveTo.mock.calls.length).toBeGreaterThanOrEqual(2)
  const anchors = context.moveTo.mock.calls
  expect(anchors.some(([rearX, y]) => rearX > padding && y < original.height / 2)).toBe(true)
  expect(anchors.some(([rearX, y]) => rearX > padding && y > original.height / 2)).toBe(true)
  expect(streakStops.mock.calls.some(([, color]) => color.startsWith(PAINT_COLORS.gold.swatch))).toBe(true)
  expect(context.createRadialGradient).not.toHaveBeenCalled()
})

it('keeps the selected trail, streak and smoke colors distinct in a combined composition', () => {
  const { context, streakStops, smokeStops } = captureArtwork()
  withShopEffectPreview(carCanvas(), { ...blue, streaks: 'gold', smoke: 'violet', lightTrails: 'blue' })
  expect(streakStops.mock.calls.some(([, color]) => color.startsWith(PAINT_COLORS.gold.swatch))).toBe(true)
  expect(smokeStops.mock.calls.some(([, color]) => color.startsWith(PAINT_COLORS.violet.swatch))).toBe(true)
  expect(streakStops.mock.calls.some(([, color]) => color.startsWith(PAINT_COLORS.blue.swatch))).toBe(true)
  expect(context.fillRect.mock.calls.length).toBeGreaterThan(2)
})

it('does not draw skid lines when only Smoke is selected', () => {
  const { context, smokeStops } = captureArtwork()
  withShopEffectPreview(carCanvas(), { ...blue, smoke: 'blue' })
  expect(smokeStops.mock.calls.some(([, color]) => color.startsWith(PAINT_COLORS.blue.swatch))).toBe(true)
  expect(context.stroke).not.toHaveBeenCalled()
})

it.each([
  { car: 'blue', skin: undefined },
  { car: 'green', skin: MONSTER_TRUCK_SKIN_ID },
] as const)('renders two smooth, fading light ribbons from the $car body lamps', ({ car, skin }) => {
  const { context, streakStops } = captureArtwork()
  const original = carCanvas()
  const composed = withShopEffectPreview(original, { car, skin, paint: 'factory', finish: 'matte', lightTrails: 'gold' })
  const padding = composed.width - original.width
  const bounds = vehicleSkinBounds(car, skin)
  const expected = resolveVehicleLightAnchors(car, skin).taillights.map(lamp => [
    padding + (lamp.x - bounds.x) / bounds.width * original.width,
    (lamp.y - bounds.y) / bounds.height * original.height,
  ])
  expect(context.moveTo.mock.calls).toHaveLength(6)
  expect(context.moveTo.mock.calls).toEqual(expected.flatMap(lamp => [lamp, lamp, lamp]))
  expect(streakStops.mock.calls).toContainEqual([0, `${PAINT_COLORS.gold.swatch}00`])
  expect(streakStops.mock.calls.some(([, color]) => color.startsWith('#f7f8fa'))).toBe(true)
  expect(context.setLineDash).not.toHaveBeenCalled()
  expect(context.createRadialGradient).not.toHaveBeenCalled()
  expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(original, padding, 0)
  expect(requireFixture(context.drawImage.mock.invocationCallOrder[0])).toBeGreaterThan(
    requireFixture(context.stroke.mock.invocationCallOrder.at(-1)),
  )
})
