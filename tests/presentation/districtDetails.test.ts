import { expect, it, vi } from 'vitest'
import { drawDistrictLot } from '@/presentation/environments/districtLots'
import { houseGround } from '@/presentation/environments/houseDetails'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { dressFrontage } from '@/presentation/environments/streetFittings'

const { makeContext, colors, rectangles, planters } = vi.hoisted(() => {
  const colors: string[] = []
  const rectangles: [number, number, number, number, string][] = []
  const planters = vi.fn()
  const makeContext = () => {
    const noop = () => undefined
    return {
      fillStyle: '',
      ellipse: vi.fn(), translate: vi.fn(), drawImage: planters,
      save: noop, restore: noop, beginPath: noop, fill: noop,
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: (_at: number, color: string) => colors.push(color) }),
      fillRect(x: number, y: number, w: number, h: number) { rectangles.push([x, y, w, h, this.fillStyle]) },
    }
  }
  return { makeContext, colors, rectangles, planters }
})

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({ createArtCanvas: () => ({ context: makeContext() }) }))
vi.mock('@/presentation/environments/grassPaintMaterials', () => ({ environmentPaintMaterial: () => ({ width: 1024, height: 1024 }) }))
vi.mock('@/presentation/environments/sceneryBitmapArt', async original => ({
  ...await original<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  getSceneryBitmap: (frame: string) => frame,
}))
vi.mock('@/presentation/environments/zoneArtMaterials', () => ({ softArtShadow: vi.fn() }))

it('varies parked-car occupancy and paint without removing the driveway', () => {
  const { context } = createArtCanvas(288)
  const render = (finish: number) => {
    rectangles.length = 0
    vi.mocked(context.translate).mockClear()
    houseGround(context, 3, false, finish)
    expect(rectangles).toContainEqual([18, -34, 26, 62, '#aaa295'])
    return { car: vi.mocked(context.translate).mock.calls.length, paint: rectangles.map(([, , , , color]) => color) }
  }
  const original = render(0)
  expect(original.car).toBe(1)
  expect(render(1).car).toBe(0)
  const repainted = render(2)
  expect(repainted.car).toBe(1)
  expect(repainted.paint).toContain('#b84632')
  expect(original.paint).toContain('#cbd3cf')
})

it('uses stable, varied planting positions across finishes on the same tower', () => {
  const { context } = createArtCanvas(288)
  const render = (finish: number) => {
    planters.mockClear()
    drawDistrictLot(context, 'downtown-block', 5, false, finish)
    return planters.mock.calls.slice(2)
  }
  const plan = render(2)
  expect(plan.length).toBeGreaterThan(1)
  expect(render(2)).toEqual(plan)
  expect(render(4)).not.toEqual(plan)
})

it('uses warm hotel lighting and varies the number and warmth of loading lamps', () => {
  const { context } = createArtCanvas(288)
  const render = (feature: 'downtown-block' | 'freight-block', variant: number, finish: number) => {
    colors.length = 0
    dressFrontage(context, feature, variant, true, finish)
    return colors.slice()
  }
  expect(render('freight-block', 8, 2)).toContain('#ffc568ab')
  expect(render('freight-block', 10, 1).filter(color => color === '#ff4e39c8')).toHaveLength(2)
  expect(render('downtown-block', 7, 4)).toContain('#ff4e39c8')
  expect(render('downtown-block', 6, 2)).toContain('#ffac4cbc')
  expect(render('downtown-block', 5, 2)).toContain('#64c9ffa6')
  expect(render('freight-block', 8, 1).filter(color => color === '#64c9ffa6')).toHaveLength(2)
  expect(render('freight-block', 8, 2).filter(color => color === '#ff9e38a1')).toHaveLength(1)
})

it('keeps the industrial wear and pallet stacks behind the apron curb', () => {
  const { context } = createArtCanvas(288)
  rectangles.length = 0
  drawDistrictLot(context, 'freight-block', 1, false)
  const apron = rectangles.length
  rectangles.length = 0
  drawDistrictLot(context, 'freight-block', 9, false, 0)
  const dressing = rectangles.slice(apron)
  expect(context.ellipse).toHaveBeenCalledOnce()
  expect(dressing.map(([, , , , color]) => color)).toContain('#847156')
  for (const [, y, , height] of dressing) expect(y + height).toBeLessThanOrEqual(48)
})
