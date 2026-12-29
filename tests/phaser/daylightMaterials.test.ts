import { describe, expect, it, vi } from 'vitest'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { SHADOW_FRAME_SIZE } from '@/phaser/rendering/sceneryShadowAtlas'
import { sceneryShadowCenter } from '@/presentation/environments/sceneryGroundEffects'
import { SCENERY_ATLASES } from '@/presentation/environments/sceneryBitmapArt'
import { finishRoadMaterial, gradeDayGround } from '@/presentation/environments/daylightMaterials'

describe('daytime prop shadows', () => {
  it.each(Object.values(SCENERY_KINDS_BY_ENVIRONMENT).flat())('projects %s with the world sun at the authored scale', kind => {
    const prop = { x: 35, y: -22, kind, size: 100 }
    const shadow = sceneryShadowCenter(prop)
    const large = sceneryShadowCenter({ ...prop, size: 150 })
    const dx = shadow.x - prop.x
    const dy = shadow.y - prop.y
    expect(dx).toBeGreaterThan(0)
    expect(dy).toBeGreaterThan(0)
    expect(dx / dy).toBeCloseTo(WORLD_LIGHTING.sunShadowDirection.x / WORLD_LIGHTING.sunShadowDirection.y)
    expect(large.x - prop.x).toBeCloseTo(dx * 1.5)
    expect(large.y - prop.y).toBeCloseTo(dy * 1.5)
  })

  it('keeps a flat book closer to its contact shadow than the teddy bear', () => {
    const prop = { x: 0, y: 0, size: 64 }
    const book = sceneryShadowCenter({ ...prop, kind: 'kids-book' })
    const teddy = sceneryShadowCenter({ ...prop, kind: 'kids-teddy' })
    expect(book.x).toBeLessThan(teddy.x)
  })

  it('keeps all shared RGBA shadow sheets under one MiB together', () => {
    const cells = SCENERY_ATLASES.reduce((count, atlas) =>
      count + atlas.columns * Math.ceil(atlas.kinds.length / atlas.columns), 0)
    expect(cells * SHADOW_FRAME_SIZE ** 2 * 4).toBeLessThan(1024 ** 2)
  })
})

describe('baked daytime material balance', () => {
  it.each([
    ['grass', 'rgba(67,107,102,.36)'],
    ['desert', 'rgba(255,184,100,.10)'],
    ['cityscape', 'rgba(147,164,183,.24)'],
    ['kids-room', 'rgba(22,29,75,.28)'],
  ] as const)('grades %s ground without replacing texture detail', (environment, tint) => {
    const context = { canvas: { width: 1024, height: 1024 }, fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
      fillStyle: '', globalCompositeOperation: 'source-over' }
    gradeDayGround(context as unknown as CanvasRenderingContext2D, environment)
    expect(context.globalCompositeOperation).toBe('source-atop')
    expect(context.fillStyle).toBe(tint)
    expect(context.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 1024, 1024)
    expect(context.restore).toHaveBeenCalledOnce()
  })

  it.each([
    ['street', 'rgba(32,36,55,.28)'],
    ['dirt', 'rgba(203,127,64,.17)'],
    ['ice', 'rgba(153,221,249,.23)'],
  ] as const)('retains the separate %s finish for Meadow roads', (surface, tint) => {
    const gradient = { addColorStop: vi.fn() }
    const layers: unknown[] = []
    const context = { canvas: { width: 256, height: 768 }, fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
      fillStyle: '', globalCompositeOperation: 'source-over', createLinearGradient: () => gradient }
    context.fillRect.mockImplementation(() => { layers.push(context.fillStyle) })
    finishRoadMaterial(context as unknown as CanvasRenderingContext2D, 'grass', surface)
    expect(layers).toEqual([tint, gradient])
  })
})
