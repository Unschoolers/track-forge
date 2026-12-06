import { describe, expect, it, vi } from 'vitest'
import { applyMaterial, groundSnowBanks, groundSnowDetail, materialPatches, snowContactShadow } from '@/presentation/surfaceMaterial'

describe('shared surface weathering', () => {
  it('stamps the supplied artwork into the clipped snow material', () => {
    const drawImage = vi.fn()
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })), fillRect: vi.fn(), drawImage, globalAlpha: 1 } as unknown as CanvasRenderingContext2D
    const image = {} as CanvasImageSource
    applyMaterial(context, 'snow', { x: 0, y: 0, width: 256, height: 256 }, { night: false, surface: 'road', snowImage: image })
    expect(drawImage).toHaveBeenCalled()
    expect(vi.mocked(context.fillRect).mock.invocationCallOrder[0]).toBeLessThan(drawImage.mock.invocationCallOrder[0]!)
    expect(drawImage.mock.calls.every(call => call[0] === image)).toBe(true)
    expect(new Set(drawImage.mock.calls.map(call => `${call[1]}:${call[2]}`)).size).toBe(16)
    expect(drawImage.mock.calls.every(call => call[3] === 128 && call[4] === 128 && call[7] === call[8])).toBe(true)
    expect(() => applyMaterial(context, 'snow', { x: 0, y: 0, width: 10, height: 10 }, { night: false, surface: 'road' })).toThrow('Snow deposit artwork is not loaded')
  })

  it('selects rotated normal-lit artwork only for daytime deposits', () => {
    const drawImage = vi.fn()
    const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })), fillRect: vi.fn(), drawImage, globalAlpha: 1 } as unknown as CanvasRenderingContext2D
    const snowImage = {} as CanvasImageSource
    const lit = {} as CanvasImageSource
    const snowLitImage = vi.fn((_angle: number, _surface: string) => lit)
    const area = { x: 0, y: 0, width: 256, height: 256 }
    const options = { night: false, surface: 'ground' as const, snowImage, snowLitImage }
    applyMaterial(context, 'snow', area, options)
    expect(snowLitImage.mock.calls).toEqual(groundSnowDetail(area, options).map(patch => [patch.angle, 'ground']))
    expect(drawImage.mock.calls.every(call => call[0] === lit)).toBe(true)
    snowLitImage.mockClear()
    drawImage.mockClear()
    applyMaterial(context, 'snow', area, { ...options, night: true })
    expect(snowLitImage).not.toHaveBeenCalled()
    expect(drawImage.mock.calls.every(call => call[0] === snowImage)).toBe(true)
  })

  it('bakes compact contact shadows beneath full-strength authored ground artwork', () => {
    const alphas: number[] = []
    const stack: number[] = []
    const context = {
      globalAlpha: 1,
      save() { stack.push(this.globalAlpha) },
      restore() { this.globalAlpha = stack.pop() ?? 1 },
      beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillRect: vi.fn(),
      drawImage: vi.fn(() => { alphas.push(context.globalAlpha) }),
    }
    const image = {} as CanvasImageSource
    applyMaterial(context as unknown as CanvasRenderingContext2D, 'snow', { x: 0, y: 0, width: 256, height: 256 }, { night: false, surface: 'ground', snowImage: image })
    expect(context.fillRect.mock.calls.length).toBeGreaterThan(1)
    expect(context.createRadialGradient).toHaveBeenCalled()
    expect(context.fillRect.mock.invocationCallOrder.at(-1)).toBeLessThan(context.drawImage.mock.invocationCallOrder[0]!)
    expect(alphas.length).toBeGreaterThan(10)
    expect(Math.min(...alphas)).toBeGreaterThanOrEqual(.5)
    expect(Math.max(...alphas)).toBeGreaterThan(.8)
    expect(context.globalAlpha).toBe(1)
  })

  it('casts compact ground shadows southeast and weakens them at night', () => {
    const patch = { x: 50, y: 50, radiusX: 20, radiusY: 20, angle: 1, opacity: .8 }
    const day = snowContactShadow(patch, false)
    expect(day.x).toBeGreaterThan(patch.x)
    expect(day.y).toBeGreaterThan(patch.y)
    expect(day.radiusX + Math.hypot(day.x - patch.x, day.y - patch.y)).toBeLessThan(Math.SQRT2 * patch.radiusX)
    expect(day.opacity).toBeGreaterThan(snowContactShadow(patch, true).opacity)
  })

  it('creates reproducible irregular deposits without unbounded work on a road mask', () => {
    const area = { x: 0, y: 0, width: 2048, height: 1024 }
    const options = { night: false, surface: 'road' as const }
    const patches = materialPatches(area, options)
    expect(patches.length).toBeGreaterThan(100)
    expect(patches.length).toBeLessThan(2200)
    expect(patches).toEqual(materialPatches(area, options))
    expect(patches.every(p => p.radiusX > 0 && p.radiusY > 0 && p.opacity <= 1)).toBe(true)
  })
  it('produces visible, varied ground deposits without changing between renders', () => {
    const area = { x: 0, y: 0, width: 256, height: 256 }
    const options = { night: false, surface: 'ground' as const, seed: 1 }
    const patches = materialPatches(area, options)
    expect(patches.length).toBeGreaterThan(10)
    expect(patches).toEqual(materialPatches(area, options))
    expect(patches).not.toEqual(materialPatches(area, { ...options, seed: 2 }))
    expect(patches.some(p => p.radiusX > 20 && p.radiusY > 10)).toBe(true)
  })
  it('places broad deterministic ground banks without hard tile edges', () => {
    const area = { x: 0, y: 0, width: 256, height: 256 }
    const banks = groundSnowBanks(area, 17)
    expect(banks).toHaveLength(4)
    expect(banks).toEqual(groundSnowBanks(area, 17))
    expect(banks).not.toEqual(groundSnowBanks(area, 18))
    for (const bank of banks) {
      const radius = Math.max(bank.radiusX, bank.radiusY)
      expect(bank.radiusX * 2).toBeGreaterThan(90)
      expect(bank.x - radius).toBeGreaterThan(0)
      expect(bank.y - radius).toBeGreaterThan(0)
      expect(bank.x + radius).toBeLessThan(area.width)
      expect(bank.y + radius).toBeLessThan(area.height)
    }
    expect(groundSnowBanks({ ...area, width: 0 })).toEqual([])
  })
  it('keeps all rotated ground detail inside the tile for every cached variant', () => {
    const area = { x: 0, y: 0, width: 256, height: 256 }
    for (let variant = 0; variant < 8; variant++) {
      const options = { night: false, surface: 'ground' as const, seed: 0x61c88647 + variant }
      const patches = groundSnowDetail(area, options)
      expect(patches.length).toBeGreaterThan(0)
      for (const patch of patches) {
        expect(patch.radiusX).toBeCloseTo(patch.radiusY)
        const radius = Math.hypot(patch.radiusX, patch.radiusY)
        expect(patch.x - radius).toBeGreaterThan(0)
        expect(patch.y - radius).toBeGreaterThan(0)
        expect(patch.x + radius).toBeLessThan(area.width)
        expect(patch.y + radius).toBeLessThan(area.height)
      }
    }
  })
  it('makes a denser, sprite-scale deposit while keeping the same material contract', () => {
    const area = { x: 256, y: 0, width: 256, height: 256 }
    const prop = materialPatches(area, { night: false, surface: 'prop' })
    expect(prop.length).toBeGreaterThan(0)
    expect(prop.every(p => p.x >= 256 && p.x < 512 && p.y >= 0 && p.y < 256)).toBe(true)
    expect(materialPatches({ ...area, width: 0 }, { night: true, surface: 'prop' })).toEqual([])
  })
})
