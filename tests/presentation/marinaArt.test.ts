import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { paintHarborLighter, paintHarborTug } from '@/presentation/environments/harborVessels'
import { MARINA } from '@/presentation/environments/marinaLayout'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { drawZoneArt } from '@/presentation/environments/zoneArt'

const { context, paints } = vi.hoisted(() => {
  const paints: string[] = []
  const gradient = () => ({ addColorStop: vi.fn() })
  const context = {
    fillStyle: '',
    fill: vi.fn(() => paints.push(context.fillStyle)),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
    beginPath: vi.fn(), ellipse: vi.fn(), moveTo: vi.fn(), quadraticCurveTo: vi.fn(),
    stroke: vi.fn(), fillRect: vi.fn(), createLinearGradient: gradient, createRadialGradient: gradient,
  }
  return { context, paints }
})
vi.mock('@/presentation/environments/meadowBitmapArt', () => ({ createArtCanvas: () => ({ context }) }))
vi.mock('@/presentation/environments/harborVessels', { spy: true })

beforeEach(() => {
  vi.clearAllMocks()
  paints.length = 0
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
