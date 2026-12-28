import { describe, expect, it, vi } from 'vitest'
import { harborCopingWriter, harborQuayFittings, paintHarborFenders } from '@/presentation/environments/harborQuay'
import { indexBitmapItems, splitBankSegment, WATER_SHALLOW_RADIUS } from '@/presentation/environments/meadowBitmapTiles'

function captureFenders(night: boolean, snow: boolean, lamp = true) {
  const strokes: { distance: number; opacity: number }[] = []
  const context = {
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
    fillStyle: '', globalAlpha: 1,
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillRect(_x: number, y: number) { strokes.push({ distance: y, opacity: this.globalAlpha }) },
  }
  paintHarborFenders(context, [{ x: 16, y: 20, angle: 0, lamp }], { night, snow })
  return { strokes, context }
}

describe('Cityscape harbor quay', () => {
  it('uses cooler steel at the edge, warmer stone above it and dark joints', () => {
    const pixels = new Uint8ClampedArray(12)
    const write = harborCopingWriter(pixels, false, new Float32Array([8, 8, 24]))
    write(0, 0, 0.5)
    write(4, 4, 0.5)
    write(8, 4, 0.5)
    const [steelRed, , steelBlue, steelAlpha, stoneRed, , stoneBlue, , jointRed] = pixels
    expect(steelBlue).toBeGreaterThan(steelRed ?? 0)
    expect(steelAlpha).toBe(255)
    expect(stoneRed).toBeGreaterThan(stoneBlue ?? 0)
    expect(jointRed).toBeLessThan(stoneRed ?? 0)
  })

  it('shares fittings across tile edges and assigns each split endpoint once', () => {
    const bank = { start: { x: 2, y: -224 }, end: { x: 2, y: 288 } }
    const segments = splitBankSegment(bank.start, bank.end)
    const index = indexBitmapItems(segments, segment => [segment.start, segment.end], WATER_SHALLOW_RADIUS + 2)
    const right = harborQuayFittings(index.get('0:0') ?? [], { x: 0, y: 0 })
    const left = harborQuayFittings(index.get('-1:0') ?? [], { x: -1, y: 0 })
    expect(right).toEqual(left)
    expect(right).toEqual(harborQuayFittings([bank], { x: 0, y: 0 }))
    expect(right.filter(fitting => fitting.y === 32)).toHaveLength(1)
    expect(right.some(fitting => fitting.lamp)).toBe(true)
    expect(harborQuayFittings(segments, { x: 2, y: 0 })).toHaveLength(0)
  })

  it('fades successive amber ripples away from a night lamp on open water', () => {
    const { strokes, context } = captureFenders(true, false)
    const ripples = strokes.filter(stroke => stroke.opacity < 1)
    expect(context.createLinearGradient).toHaveBeenCalledTimes(ripples.length)
    expect(ripples.length).toBeGreaterThan(2)
    for (const [index, ripple] of ripples.entries()) {
      const previous = ripples[index - 1]
      expect(ripple.distance).toBeLessThan(WATER_SHALLOW_RADIUS)
      if (!previous) continue
      expect(ripple.opacity).toBeLessThan(previous.opacity)
      expect(ripple.distance).toBeGreaterThan(previous.distance)
    }
  })

  it.each([
    { night: false, snow: false, lamp: true },
    { night: true, snow: true, lamp: true },
    { night: true, snow: false, lamp: false },
  ])('renders only the rubber fender under $night/$snow/$lamp', ({ night, snow, lamp }) => {
    const { strokes, context } = captureFenders(night, snow, lamp)
    expect(strokes).toHaveLength(2)
    expect(context.createLinearGradient).not.toHaveBeenCalled()
  })
})
