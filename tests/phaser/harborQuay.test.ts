import { describe, expect, it, vi } from 'vitest'
import { harborCopingWriter, harborQuayFittings, paintHarborCleats, paintHarborFenders } from '@/presentation/environments/harborQuay'
import { indexBitmapItems, splitBankSegment, WATER_SHALLOW_RADIUS } from '@/presentation/environments/meadowBitmapTiles'

function recordQuayArtwork() {
  const rectangles: { x: number; y: number; width: number; height: number; opacity: number; paint: string | CanvasGradient }[] = []
  const ovals: { x: number; y: number; radiusX: number; radiusY: number; paint: string | CanvasGradient }[] = []
  const opacities: number[] = []
  const context = {
    save() { opacities.push(this.globalAlpha) },
    restore() { this.globalAlpha = opacities.pop() ?? 1 },
    translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), fill: vi.fn(),
    fillStyle: '' as string | CanvasGradient, globalAlpha: 1,
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillRect(x: number, y: number, width: number, height: number) {
      rectangles.push({ x, y, width, height, opacity: this.globalAlpha, paint: this.fillStyle })
    },
    ellipse(x: number, y: number, radiusX: number, radiusY: number) {
      ovals.push({ x, y, radiusX, radiusY, paint: this.fillStyle })
    },
  }
  return { rectangles, ovals, context }
}

const mooring = { x: 16, y: 20, angle: Math.PI / 3, lamp: true }

function copingSample(night: boolean, along: number, distance: number) {
  const data = new Uint8ClampedArray(4)
  harborCopingWriter(data, night, new Float32Array([along]))(0, distance, 0.5)
  return { red: data[0] ?? 0, green: data[1] ?? 0, blue: data[2] ?? 0, opacity: data[3] ?? 0 }
}

describe('Cityscape harbor quay', () => {
  it.each([false, true])('bakes a wet steel nosing, raised blockwork and a recessed foot (night %s)', night => {
    const wetSteel = copingSample(night, 8, 0)
    const drySteel = copingSample(night, 8, 2)
    const limestone = copingSample(night, 8, 4)
    const joint = copingSample(night, 24, 4)
    const foot = copingSample(night, 8, 8)
    expect(wetSteel.green).toBeGreaterThan(wetSteel.red)
    expect(wetSteel.green).toBeGreaterThan(drySteel.green)
    expect(wetSteel.opacity).toBe(255)
    expect(limestone.red).toBeGreaterThan(limestone.blue)
    expect(foot.opacity).toBe(255)
    expect(foot.red).toBeLessThan(limestone.red)
    expect(joint.red).toBeLessThan(limestone.red)
    expect(copingSample(night, 8, 9).opacity).toBe(0)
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

  it('renders a bright point lamp and compact amber glow on the same mooring at night', () => {
    const day = recordQuayArtwork()
    const night = recordQuayArtwork()
    paintHarborCleats(day.context, [mooring], false)
    paintHarborCleats(night.context, [mooring], true)
    expect(day.context.createRadialGradient).not.toHaveBeenCalled()
    expect(night.context.createRadialGradient).toHaveBeenCalledOnce()
    expect(day.rectangles).toHaveLength(1)
    expect(day.rectangles[0]?.y).toBeLessThan(0)
    expect(night.ovals.at(-1)?.paint).not.toEqual(day.ovals.at(-1)?.paint)
    expect(night.context.translate).toHaveBeenNthCalledWith(1, mooring.x, mooring.y)
    expect(night.context.rotate).toHaveBeenCalledWith(mooring.angle)
    expect(night.ovals.every(({ y, radiusY }) => y + radiusY <= 0)).toBe(true)
  })

  it('adds a soft pool and fading broken reflections below a night lamp on open water', () => {
    const { rectangles, context } = recordQuayArtwork()
    paintHarborFenders(context, [mooring], { night: true, snow: false })
    const ripples = rectangles.filter(stroke => stroke.opacity < 1)
    expect(context.createRadialGradient).toHaveBeenCalledOnce()
    expect(context.createLinearGradient).toHaveBeenCalledTimes(ripples.length)
    expect(ripples.length).toBeGreaterThan(2)
    expect(ripples[0]?.opacity).toBeGreaterThan(0.5)
    for (const [index, ripple] of ripples.entries()) {
      const previous = ripples[index - 1]
      const farthestEnd = Math.max(Math.abs(ripple.x), Math.abs(ripple.x + ripple.width))
      expect(Math.hypot(farthestEnd, ripple.y + ripple.height)).toBeLessThan(WATER_SHALLOW_RADIUS)
      if (!previous) continue
      expect(ripple.opacity).toBeLessThan(previous.opacity)
      expect(ripple.y).toBeGreaterThan(previous.y + previous.height)
    }
    expect(new Set(ripples.map(({ x, width }) => x + width / 2)).size).toBeGreaterThan(2)
    expect(context.globalAlpha).toBe(1)
  })

  it.each([
    { night: false, snow: false, lamp: true },
    { night: true, snow: true, lamp: true },
    { night: true, snow: false, lamp: false },
  ])('renders a pair of recessed tire fenders without water lighting under $night/$snow/$lamp', ({ night, snow, lamp }) => {
    const { ovals, rectangles, context } = recordQuayArtwork()
    paintHarborFenders(context, [{ ...mooring, lamp }], { night, snow })
    const centers = [...new Set(ovals.map(oval => oval.x))]
    expect(centers).toHaveLength(2)
    expect(centers[0]).toBeLessThan(0)
    expect(centers[1]).toBeGreaterThan(0)
    for (const center of centers) {
      const profiles = ovals.filter(oval => oval.x === center)
      expect(new Set(profiles.map(oval => oval.paint)).size).toBeGreaterThan(2)
      expect(profiles.at(-1)?.radiusX).toBeLessThan(profiles.at(-2)?.radiusX ?? 0)
    }
    expect(rectangles).toHaveLength(0)
    expect(context.createLinearGradient).not.toHaveBeenCalled()
    expect(context.createRadialGradient).not.toHaveBeenCalled()
  })
})
