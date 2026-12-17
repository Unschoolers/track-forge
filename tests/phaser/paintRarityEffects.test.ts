import type Phaser from 'phaser'
import { describe, expect, it, vi } from 'vitest'
import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkinId'
import { CAR_IDS } from '@/domain/model'
import { CAR_PALETTE } from '@/domain/progression/carPaint'
import { PaintRarityEffects, paintEffectTier } from '@/phaser/rendering/paintRarityEffects'

const pose = { x: 100, y: 50, angle: 0, width: 40, height: 20, rear: -20, depth: 5 }

function fixture() {
  const keys = new Set<string>()
  const ctx = {
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: vi.fn(),
  }
  const pools: { depth: number; births: { x: number; y: number; scale: number; particle: { velocityX: number; velocityY: number } }[]; preUpdate: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }[] = []
  const images: { depth: number; visible: boolean; destroy: ReturnType<typeof vi.fn> }[] = []
  const scene = {
    textures: {
      exists: (key: string) => keys.has(key),
      createCanvas: vi.fn((key: string) => { keys.add(key); return { context: ctx, refresh: vi.fn() } }),
    },
    add: {
      image: vi.fn((_x: number, _y: number, key: string) => {
        const sprite = {
          texture: { key }, depth: 0, visible: true,
          setTexture(next: string) { this.texture.key = next; return this },
          setDepth(depth: number) { this.depth = depth; return this },
          setPosition: () => sprite, setRotation: () => sprite, setDisplaySize: () => sprite, setAlpha: () => sprite,
          setVisible(visible: boolean) { this.visible = visible; return this },
          destroy: vi.fn(),
        }
        images.push(sprite)
        return sprite
      }),
      particles: vi.fn((_x: number, _y: number, _key: string, config: { scale: (() => number) | { start: number; end: number } }) => {
        const births: { x: number; y: number; scale: number; particle: { velocityX: number; velocityY: number } }[] = []
        const emitter = {
          depth: 0, births,
          setDepth(depth: number) { this.depth = depth; return this },
          setActive: () => emitter,
          getAliveParticleCount: () => births.length,
          emitParticleAt: (x: number, y: number) => {
            const particle = { velocityX: 0, velocityY: 0 }
            births.push({ x, y, scale: typeof config.scale === 'function' ? config.scale() : config.scale.start, particle })
            return particle
          },
          preUpdate: vi.fn(), destroy: vi.fn(),
        }
        pools.push(emitter)
        return emitter
      }),
    },
  }
  return { scene, images, pools, phaser: scene as unknown as Phaser.Scene }
}

describe('equipped paint effects', () => {
  it('uses the authoritative per-car paint tiers and preserves legacy/factory colors', () => {
    for (const car of CAR_IDS) {
      const [common, uncommon, rare, superRare] = CAR_PALETTE[car]
      expect(paintEffectTier(car, 'factory')).toBeUndefined()
      expect(paintEffectTier(car, common)).toBeUndefined()
      expect(paintEffectTier(car, uncommon)).toBeUndefined()
      expect(paintEffectTier(car, rare)).toBe('neon')
      expect(paintEffectTier(car, superRare)).toBe('glitter')
    }
    expect(paintEffectTier('blue', 'gold')).toBeUndefined()
  })

  it('uses the selected neon independently from the paint', () => {
    const { scene, phaser } = fixture()
    const fx = new PaintRarityEffects(phaser, 'high', false, false, true)
    fx.beginFrame(.1, true)
    fx.draw('blue', 'silver', pose, { moving: true, neonColor: 'violet' })
    expect(scene.textures.createCanvas).toHaveBeenCalledWith('trackforge-paint-neon-v1-violet', 64, 64)
    fx.destroy()
  })

  it('keeps the neon below both car layers, reuses its texture and hides unused sprites', () => {
    const { scene, phaser, images, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, 'high', true, false, true)
    for (let i = 0; i < 3; i++) {
      fx.beginFrame(.1, true)
      fx.draw('blue', 'violet', pose, { moving: true })
      fx.draw('blue', 'violet', { ...pose, depth: 15 }, { moving: true })
      fx.endFrame()
    }
    expect(scene.textures.createCanvas).toHaveBeenCalledTimes(1)
    expect(images.map(image => image.depth)).toEqual([4.85, 14.85])
    expect(pools).toHaveLength(0)
    fx.beginFrame(.1, true)
    fx.draw('blue', 'factory', pose, { moving: true })
    fx.endFrame()
    expect(images.every(image => !image.visible)).toBe(true)
    fx.destroy()
    for (const image of images) expect(image.destroy).toHaveBeenCalledOnce()
  })

  it('emits tiny gold stars behind moving Super rare cars, freezes on pause and shares the live cap across layers', () => {
    const { phaser, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, 'low', false, false, true)
    fx.beginFrame(.1, true)
    fx.draw('red', 'gold', pose, { moving: false })
    fx.beginFrame(.1, true)
    fx.draw('red', 'gold', pose, { moving: false })
    expect(pools).toHaveLength(0)
    for (let i = 0; i < 40; i++) {
      fx.beginFrame(.1, true)
      fx.draw('red', 'gold', pose, { moving: true })
      fx.draw('blue', 'silver', { ...pose, depth: 15 }, { moving: true })
      fx.endFrame()
    }
    expect(pools.map(pool => pool.depth)).toEqual([6.03, 16.03])
    const births = pools.flatMap(pool => pool.births)
    expect(births).toHaveLength(8)
    expect(births.every(birth => birth.x < pose.x - 20)).toBe(true)
    for (const pool of pools) pool.preUpdate.mockClear()
    fx.beginFrame(0, false)
    fx.draw('red', 'gold', pose, { moving: true })
    expect(pools.flatMap(pool => pool.births)).toHaveLength(8)
    for (const pool of pools) expect(pool.preUpdate).not.toHaveBeenCalled()
    fx.destroy()
    for (const pool of pools) expect(pool.destroy).toHaveBeenCalledOnce()
  })

  it('emits the bounded gold-star trail for a moving Legendary skin without applying paint neon', () => {
    const { phaser, images, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, 'medium', false, false, true)
    fx.beginFrame(.12, true)
    fx.drawLegendarySkin(pose, true, VINTAGE_SKIN_ID)
    expect(pools).toHaveLength(0)
    fx.beginFrame(.12, true)
    fx.drawLegendarySkin(pose, true, VINTAGE_SKIN_ID)
    expect(images).toHaveLength(0)
    expect(pools).toHaveLength(1)
    expect(pools[0]?.births[0]?.x).toBeLessThan(78)
    expect(pools[0]?.births[0]?.y).toBeGreaterThan(42.5)
    expect(pools[0]?.births[0]?.y).toBeLessThan(57.5)
    expect(pools[0]?.births).toHaveLength(2)
    expect(pools[0]?.births[0]?.y).toBeLessThan(pose.y)
    expect(pools[0]?.births[1]?.y).toBeGreaterThan(pose.y)
    expect(pools[0]?.births.every(birth => birth.scale * 24 >= pose.height * .6)).toBe(true)
    fx.beginFrame(.12, false)
    fx.drawLegendarySkin(pose, true, VINTAGE_SKIN_ID)
    expect(pools[0]?.births).toHaveLength(2)
    fx.destroy()
  })

  it.each([['low', 8], ['medium', 16], ['high', 32]] as const)('keeps Legendary and Super rare stars within the shared %s budget', (quality, budget) => {
    const { phaser, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, quality, false, false, true)
    for (let i = 0; i < 40; i++) {
      fx.beginFrame(.1, true)
      fx.drawLegendarySkin(pose, true, VINTAGE_SKIN_ID)
      fx.draw('red', 'gold', { ...pose, depth: 15 }, { moving: true })
      fx.endFrame()
    }
    expect(pools.flatMap(pool => pool.births)).toHaveLength(budget)
    expect(pools[0]?.births.every(birth => birth.scale >= .52)).toBe(true)
    expect(pools[1]?.births.every(birth => birth.scale >= .13 && birth.scale <= .23)).toBe(true)
    fx.destroy()
  })

  it('emits dark smoke from both side outlets, rotated with the Monster Truck, without stars', () => {
    const { scene, phaser, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, 'high', false, false, true)
    fx.beginFrame(.1, true)
    fx.drawLegendarySkin(pose, true, MONSTER_TRUCK_SKIN_ID)
    expect(scene.textures.createCanvas).toHaveBeenCalledWith('trackforge-particle-cloud-v1', 64, 64)
    expect(scene.add.particles).toHaveBeenCalledWith(0, 0, 'trackforge-particle-cloud-v1', expect.objectContaining({ tint: 0x595b60, scale: expect.objectContaining({ start: .12, end: .34 }) }))
    const births = pools[0]?.births ?? []
    expect(births).toHaveLength(2)
    expect(births[0]).toMatchObject({ x: 98.4, y: 45.2, particle: { velocityX: -18, velocityY: -14 } })
    expect(births[1]).toMatchObject({ x: 98.4, y: 54.8, particle: { velocityX: -18, velocityY: 14 } })
    fx.beginFrame(.1, true)
    fx.drawLegendarySkin({ ...pose, angle: Math.PI / 2 }, true, MONSTER_TRUCK_SKIN_ID)
    expect(births[2]?.x).toBeCloseTo(104.8)
    expect(births[2]?.y).toBeCloseTo(48.4)
    expect(births[2]?.particle.velocityX).toBeCloseTo(14)
    expect(births[2]?.particle.velocityY).toBeCloseTo(-18)
    expect(scene.textures.createCanvas).toHaveBeenCalledTimes(1)
    fx.beginFrame(0, false)
    fx.drawLegendarySkin(pose, true, MONSTER_TRUCK_SKIN_ID)
    expect(births).toHaveLength(4)
    fx.destroy()
    expect(pools[0]?.destroy).toHaveBeenCalledOnce()
  })

  it('alternates side outlets on low quality and shares the cap with stars across elevations', () => {
    const { phaser, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, 'low', false, false, true)
    for (let i = 0; i < 20; i++) {
      fx.beginFrame(.1, true)
      fx.drawLegendarySkin(pose, true, MONSTER_TRUCK_SKIN_ID)
      fx.drawLegendarySkin({ ...pose, depth: 15 }, true, VINTAGE_SKIN_ID)
    }
    expect(pools.map(pool => pool.depth)).toEqual([6.03, 16.03])
    expect(pools.flatMap(pool => pool.births)).toHaveLength(8)
    expect(pools[0]?.births.map(birth => birth.y)).toEqual([45.2, 54.8, 45.2, 54.8])
    expect(pools[1]?.births.every(birth => birth.x < 78)).toBe(true)
    fx.destroy()
  })

  it.each([[true, true], [false, false]])('retains neon but omits animation for reduced motion or unavailable native particles', (reducedMotion, nativeParticles) => {
    const { phaser, images, pools } = fixture()
    const fx = new PaintRarityEffects(phaser, 'high', false, reducedMotion, nativeParticles)
    fx.beginFrame(.1, true)
    fx.draw('red', 'gold', pose, { moving: true })
    fx.drawLegendarySkin(pose, true, VINTAGE_SKIN_ID)
    fx.drawLegendarySkin(pose, true, MONSTER_TRUCK_SKIN_ID)
    fx.endFrame()
    expect(images).toHaveLength(1)
    expect(pools).toHaveLength(0)
    fx.destroy()
  })
})
