import { describe, expect, it } from 'vitest'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { sceneryShadowCenter, SHADOW_FRAME_SIZE } from '@/phaser/rendering/sceneryShadowAtlas'
import { SCENERY_ATLASES } from '@/presentation/environments/sceneryBitmapArt'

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

  it('keeps all five shared RGBA shadow sheets under one MiB together', () => {
    const cells = SCENERY_ATLASES.reduce((count, atlas) =>
      count + atlas.columns * Math.ceil(atlas.kinds.length / atlas.columns), 0)
    expect(cells * SHADOW_FRAME_SIZE ** 2 * 4).toBeLessThan(1024 ** 2)
  })
})
