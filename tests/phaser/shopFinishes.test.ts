import { expect, it, vi } from 'vitest'
import { drawMetallicReflection, finishStyle, METALLIC_STUDIO_ANGLE } from '@/presentation/metallicVehicleFinish'

function staticReflection() {
  const mask = { width: 192, height: 96 } as HTMLCanvasElement
  const stops = vi.fn<(offset: number, color: string) => void>()
  const composites: string[] = []
  const context = {
    globalCompositeOperation: 'source-over',
    createLinearGradient: vi.fn(() => ({ addColorStop: stops })),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(() => { composites.push(context.globalCompositeOperation) }),
  }
  return { mask, stops, composites, context }
}

it('gives Chrome stronger bands and reserves angle-based tinting for Pearlescent', () => {
  const matt = finishStyle('matte')
  const metal = finishStyle('metallic')
  const chrome = finishStyle('chrome')
  const pearl = finishStyle('pearlescent')
  expect(matt).toBeUndefined()
  expect(chrome?.bands[0]).toBeGreaterThan(metal?.bands[0] ?? 0)
  expect(chrome?.bands[2]).toBeGreaterThan(metal?.bands[2] ?? 0)
  expect(chrome?.material[1]).toBe(0)
  expect(chrome?.bands[2]).toBeGreaterThan(.8)
  expect(pearl?.material[0]).toBe(0)
  expect(pearl?.material[1]).toBe(1)
  expect(pearl?.bands[0]).toBeGreaterThan(metal?.bands[0] ?? 0)
  expect(pearl?.bands[0]).toBeLessThan(chrome?.bands[0] ?? 0)
  expect(pearl?.bands[1]).toBeGreaterThan(metal?.bands[1] ?? 0)
})

it.each([false, true])('uses distinct masked static highlights at night=%s', night => {
  const chrome = staticReflection()
  const pearl = staticReflection()
  drawMetallicReflection(chrome.context as unknown as CanvasRenderingContext2D, chrome.mask,
    METALLIC_STUDIO_ANGLE, night, finishStyle('chrome'))
  drawMetallicReflection(pearl.context as unknown as CanvasRenderingContext2D, pearl.mask,
    METALLIC_STUDIO_ANGLE, night, finishStyle('pearlescent'))
  expect(chrome.stops.mock.calls).not.toEqual(pearl.stops.mock.calls)
  for (const { mask, context, composites } of [chrome, pearl]) {
    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(mask, 0, 0)
    expect(composites).toEqual(['destination-in'])
    expect(context.globalCompositeOperation).toBe('source-over')
  }
})

function reflectionColor(color: string) {
  const rgba = Number.parseInt(color.slice(1), 16)
  return { r: rgba >>> 24, g: (rgba >>> 16) & 255, b: (rgba >>> 8) & 255, a: rgba & 255 }
}

it.each([false, true])('keeps Chrome smoked between mirror peaks at night=%s', night => {
  const { context, mask, stops } = staticReflection()
  drawMetallicReflection(context as unknown as CanvasRenderingContext2D, mask,
    METALLIC_STUDIO_ANGLE, night, finishStyle('chrome'))
  const colors = stops.mock.calls.map(([, color]) => reflectionColor(color))
  for (const edge of [colors[0], colors.at(-1)]) {
    expect(edge?.a).toBeGreaterThan(30)
    expect(edge?.a).toBeLessThan(80)
    expect(edge?.r).toBeLessThan(40)
  }
  expect(colors.filter(({ r, g, b, a }) => Math.max(r, g, b) < 80 && a >= 175).length).toBeGreaterThanOrEqual(2)
  expect(colors.some(({ r, g, b, a }) => Math.min(r, g, b) >= 200 && a >= 230)).toBe(true)
})

it.each([false, true])('shows saturated teal, violet and warm Pearl highlights at night=%s', night => {
  const { context, mask, stops } = staticReflection()
  drawMetallicReflection(context as unknown as CanvasRenderingContext2D, mask,
    METALLIC_STUDIO_ANGLE, night, finishStyle('pearlescent'))
  const colors = stops.mock.calls.map(([, color]) => reflectionColor(color))
  expect(colors[0]?.a).toBe(0)
  expect(colors.at(-1)?.a).toBe(0)
  const visible = colors.filter(({ a }) => a >= 128)
  expect(visible.some(({ r, g, b }) => g >= r + 80 && b >= r + 80)).toBe(true)
  expect(visible.some(({ r, g, b }) => b >= g + 90 && r >= g + 20)).toBe(true)
  expect(visible.some(({ r, g, b }) => r >= b + 90 && g >= b + 60)).toBe(true)
})
