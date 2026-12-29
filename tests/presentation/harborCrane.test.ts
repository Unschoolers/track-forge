// @vitest-environment jsdom
import { zoneStampBounds } from '@/presentation/environments/zoneViewBounds'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORLD_LIGHTING, projectSunShadow } from '@/phaser/rendering/lighting'
import { BOOM, drawHarborCrane } from '@/presentation/environments/harborCrane'
import { drawCraneStamp } from '@/presentation/environments/zoneStamps'
import { requireFixture } from '../fixtures/requireFixture'

function craneCanvas() {
  const paints: string[] = []
  const drawing = {
    beginPath: vi.fn(), stroke: vi.fn(), save: vi.fn(), restore: vi.fn(),
    moveTo: vi.fn<CanvasRenderingContext2D['moveTo']>(),
    lineTo: vi.fn<CanvasRenderingContext2D['lineTo']>(),
    fillRect: vi.fn(function (this: { fillStyle: string }, ..._area: Parameters<CanvasRenderingContext2D['fillRect']>) {
      paints.push(this.fillStyle)
    }),
    translate: vi.fn<CanvasRenderingContext2D['translate']>(),
    createRadialGradient: vi.fn((..._coordinates: Parameters<CanvasRenderingContext2D['createRadialGradient']>) => ({ addColorStop: vi.fn() })),
    rotate: vi.fn(), scale: vi.fn(), drawImage: vi.fn(),
    lineWidth: 1, fillStyle: '',
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  vi.mocked(HTMLCanvasElement.prototype.getContext, { partial: true }).mockReturnValue(drawing)
  const context = requireFixture(document.createElement('canvas').getContext('2d'))
  return { context, drawing, paints }
}

describe('overhead harbor crane', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps the shadow in the world sun direction when the crane rotates', () => {
    const { context, drawing } = craneCanvas()
    const worldSun = WORLD_LIGHTING.sunShadowDirection
    const angle = 1.28
    drawHarborCrane(context, angle, false)
    const [x, y] = requireFixture(drawing.translate.mock.calls[0])
    const worldX = x * Math.cos(angle) - y * Math.sin(angle)
    const worldY = x * Math.sin(angle) + y * Math.cos(angle)
    expect(worldX).toBeGreaterThan(0)
    expect(worldY / worldX).toBeCloseTo(worldSun.y / worldSun.x)
    expect(drawing.restore.mock.calls).toHaveLength(drawing.save.mock.calls.length)
  })

  it('fits the bake bounds and leaves the cantilever bays open on the road', () => {
    const { context, drawing } = craneCanvas()
    drawHarborCrane(context, 0, true)
    const path = [...drawing.moveTo.mock.calls, ...drawing.lineTo.mock.calls]
    const rects = drawing.fillRect.mock.calls
    const [shadowX, shadowY] = requireFixture(drawing.translate.mock.calls[0])
    const padding = Math.hypot(shadowX, shadowY) + 2 // Worst heading plus half a stroke.
    const points = [...path, ...rects.flatMap(([x, y, width, height]) => [[x, y], [x + width, y + height]])]
    expect(Math.max(...points.map(point => Math.hypot(...point))) + padding).toBeLessThan(140)
    expect(path.some(([, y]) => y >= 100)).toBe(true)
    const roadFills = rects.filter(([, y, , height]) => y + height > 42)
    expect(roadFills.length).toBeGreaterThan(0)
    // Only compact trolley hardware may fill a region inside the open rails.
    expect(roadFills.every(([, , width, height]) => width <= 11 && height <= 6)).toBe(true)
  })

  it('hangs the load between the yard and the feet, leaving the road clear', () => {
    const { context, drawing } = craneCanvas()
    drawHarborCrane(context, 0, false)
    const loads = drawing.fillRect.mock.calls.filter(([, , width]) => width >= 40)
    expect(loads).toHaveLength(2) // Projected load and its solid silhouette
    const [x, y, width, height] = requireFixture(loads.at(-1))
    expect(x + width / 2).toBe(0)
    expect(y + height).toBeLessThan(19)
    expect(loads[0]).toEqual(loads[1])
  })

  it('adds a red lamp halo at each portal end only in the night bake', () => {
    const { context, drawing } = craneCanvas()
    drawHarborCrane(context, 0, false)
    expect(drawing.createRadialGradient).not.toHaveBeenCalled()
    drawHarborCrane(context, 0, true)
    const [left, right] = drawing.createRadialGradient.mock.results
    expect(left?.value.addColorStop).toHaveBeenCalledWith(0, expect.stringMatching(/^#ff/))
    expect(right?.value.addColorStop).toHaveBeenCalledWith(0, expect.stringMatching(/^#ff/))
  })

  it('bakes the navigation pin and service strip at night and rotates the crane stamp as one layer', () => {
    const { context, drawing, paints } = craneCanvas()
    const item = { x: 4, y: 8, angle: 1.23, kind: 'city-industrial', feature: 'freight-block', size: 96, variant: 0, phase: 0 } as const
    const lights = ['#e94759', '#fff0d3', '#7cd2c5']
    drawCraneStamp(context, item, false)
    expect(paints.filter(paint => lights.includes(paint))).toEqual([])
    drawCraneStamp(context, item, true)
    expect(paints).toEqual(expect.arrayContaining(lights))
    expect(drawing.createRadialGradient).toHaveBeenCalledTimes(3)
    const [x, y, , , , radius] = requireFixture(drawing.createRadialGradient.mock.calls.at(-1))
    expect(x).toBe(0)
    expect(Math.abs(y - BOOM.reach * BOOM.unit)).toBeLessThan(1)
    expect(radius).toBeLessThanOrEqual(3)
    drawCraneStamp(context, item, true)
    expect(drawing.rotate.mock.calls).toEqual([[item.angle], [item.angle], [item.angle]])
    expect(drawing.drawImage).toHaveBeenCalledTimes(3)
    expect(drawing.createRadialGradient).toHaveBeenCalledTimes(3)
  })
})

it('includes the boom and its shadow in the chunk bounds only for crane lots', () => {
  const item = { x: 0, y: 0, kind: 'city-industrial', feature: 'freight-block', size: 96, variant: 0, phase: 0, angle: 0 } as const
  expect(zoneStampBounds(item).bottom).toBeLessThan(100)
  for (const angle of [0, .8, 1.7, 3.4, 4.8]) {
    const bounds = zoneStampBounds({ ...item, angle, crane: true })
    const point = { x: -Math.sin(angle) * 100, y: Math.cos(angle) * 100 }
    for (const p of [point, projectSunShadow(point, 20)]) {
      expect(p.x).toBeGreaterThan(bounds.left)
      expect(p.x).toBeLessThan(bounds.right)
      expect(p.y).toBeGreaterThan(bounds.top)
      expect(p.y).toBeLessThan(bounds.bottom)
    }
  }
})
