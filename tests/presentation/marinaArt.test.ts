import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { paintHarborLighter, paintHarborTug } from '@/presentation/environments/harborVessels'
import { MARINA } from '@/presentation/environments/marinaLayout'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { drawZoneArt } from '@/presentation/environments/zoneArt'
import { createZoneStamp, zoneSpriteRotation } from '@/presentation/environments/zoneStamps'

const { context, paints, rectangles } = vi.hoisted(() => {
  const paints: string[] = []
  const rectangles: { color: string; area: Parameters<CanvasRenderingContext2D['fillRect']> }[] = []
  const gradient = () => ({ addColorStop: vi.fn() })
  const context = {
    fillStyle: '',
    fill: vi.fn(() => paints.push(context.fillStyle)),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
    beginPath: vi.fn(), ellipse: vi.fn(), moveTo: vi.fn(), quadraticCurveTo: vi.fn(),
    getTransform: () => ({ a: 1, b: 0 }),
    stroke: vi.fn(), createLinearGradient: gradient, createRadialGradient: gradient,
    fillRect: vi.fn((...area: Parameters<CanvasRenderingContext2D['fillRect']>) => rectangles.push({ color: context.fillStyle, area })),
  }
  return { context, paints, rectangles }
})
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas: (width: number, height = width) => ({ canvas: { width, height }, context }),
}))
vi.mock('@/presentation/environments/harborVessels', { spy: true })

beforeEach(() => {
  vi.clearAllMocks()
  paints.length = 0
  rectangles.length = 0
  vi.stubGlobal('Path2D', class {})
})
afterEach(() => vi.unstubAllGlobals())

function render(variant: number, night: boolean): void {
  drawZoneArt(createArtCanvas(256).context, { feature: 'city-marina', variant }, 0, night)
}

it.each([
  { variant: 0, vesselPaints: [] },
  { variant: 1, vesselPaints: [paintHarborTug] },
  { variant: 2, vesselPaints: [paintHarborLighter, paintHarborTug] },
  { variant: 3, vesselPaints: [paintHarborTug, paintHarborLighter] },
])('keeps the berth layout and paints the assigned vessels in variant $variant', ({ variant, vesselPaints }) => {
  render(variant, false)
  expect(context.rotate.mock.calls).toEqual(MARINA.hulls.map(({ turn }) => [turn]))
  expect(context.translate.mock.calls).toEqual(expect.arrayContaining(MARINA.hulls.map(({ x, y }) => [x, y])))
  const ordered = [paintHarborTug, paintHarborLighter]
    .flatMap(paint => vi.mocked(paint).mock.invocationCallOrder.map(order => ({ order, paint })))
    .sort((a, b) => a.order - b.order)
  expect(ordered.map(({ paint }) => paint)).toEqual(vesselPaints)
})

it('paints the working vessels’ red and green markers only at night', () => {
  const markers = ['#ef7d6c', '#84daa8']
  render(2, false)
  expect(paints.filter(paint => markers.includes(paint))).toEqual([])
  paints.length = 0
  render(2, true)
  expect(paints.filter(paint => markers.includes(paint))).toEqual([...markers, ...markers])
})

it.each([false, true])('keeps the working lift inside the pier head for night=%s', night => {
  const isLift = ({ color }: typeof rectangles[number]) => color === (night ? '#866b43' : '#bb8e40')
  render(0, night)
  expect(rectangles.filter(isLift)).toEqual([])
  render(2, night)
  const lifts = rectangles.filter(isLift)
  expect(lifts).toHaveLength(1)
  const [x, y, width, height] = requireFixture(lifts[0]).area
  expect(x).toBeGreaterThanOrEqual(MARINA.head.x)
  expect(y).toBeGreaterThanOrEqual(MARINA.head.y)
  expect(x + width).toBeLessThanOrEqual(MARINA.head.x + MARINA.head.width)
  expect(y + height).toBeLessThanOrEqual(MARINA.head.y + MARINA.head.height)
})

it('bakes paired navigation lamps and bounded broken reflections only at night', () => {
  const signals = ['#ec586e', '#62c8b7']
  const isSignalSpill = ({ color }: typeof rectangles[number]) => /^rgba\((238,80,104|94,216,194),/.test(color)
  render(0, false)
  expect(paints.filter(paint => signals.includes(paint))).toEqual([])
  expect(rectangles.filter(isSignalSpill)).toEqual([])
  render(0, true)
  expect(paints.filter(paint => signals.includes(paint))).toEqual(signals)
  const fragments = rectangles.filter(isSignalSpill)
  expect(fragments).toHaveLength(6)
  for (const { color, area: [x, y, width, height] } of fragments) {
    expect(x < 0).toBe(color.startsWith('rgba(238,'))
    expect(y).toBeGreaterThan(MARINA.head.y + MARINA.head.height)
    expect(y + height).toBeLessThan(MARINA.water.bottom)
    expect(width).toBeLessThan(4)
  }
})

it('keeps the marina lights in the same cached stamp across its world headings', () => {
  const marina = { kind: 'city-industrial', feature: 'city-marina', variant: 0, angle: 0 } as const
  const night = createZoneStamp(marina, true, 0)
  expect(paints).toContain('#ec586e')
  const rotated = { ...marina, angle: Math.PI / 2 }
  expect(createZoneStamp(rotated, true, 0)).toBe(night)
  expect(zoneSpriteRotation(rotated)).toBe(rotated.angle)
  expect(paints.filter(paint => paint === '#ec586e')).toHaveLength(1)
})
