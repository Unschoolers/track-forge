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
  expect(pearl?.material[1]).toBeGreaterThan(0)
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
