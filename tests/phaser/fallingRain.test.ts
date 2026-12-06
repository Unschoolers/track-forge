import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { FallingPrecipitation, RAIN_LAYERS, SNOW_LAYERS } from '@/phaser/rendering/fallingRain'

describe('weather particle quality budget', () => {
  it('keeps two falling rain layers on High and progressively reduces budgets', () => {
    const budget = (quality: keyof typeof RAIN_LAYERS) => RAIN_LAYERS[quality].reduce((total, layer) => total + layer.maxAlive, 0)
    expect(RAIN_LAYERS.high).toHaveLength(2)
    expect(budget('high')).toBe(440)
    expect(budget('medium')).toBeLessThan(budget('high'))
    expect(budget('low')).toBeLessThan(budget('medium'))
    expect(RAIN_LAYERS.high.every(layer => layer.speed > 0)).toBe(true)
    const snowBudget = (quality: keyof typeof SNOW_LAYERS) => SNOW_LAYERS[quality].reduce((total, layer) => total + layer.maxAlive, 0)
    expect(snowBudget('high')).toBe(1120)
    expect(snowBudget('medium')).toBe(440)
    expect(snowBudget('low')).toBe(170)
    expect(SNOW_LAYERS.high.map(layer => layer.rate)).toEqual([210, 120])
    expect(SNOW_LAYERS.medium[0]?.rate).toBe(150)
    expect(SNOW_LAYERS.low[0]?.rate).toBe(70)
    expect(snowBudget('medium')).toBeLessThan(snowBudget('high'))
    expect(snowBudget('low')).toBeLessThan(snowBudget('medium'))
    expect(SNOW_LAYERS.high.every(layer => RAIN_LAYERS.high.every(rain => layer.speed < rain.speed))).toBe(true)
  })
})

it.each(['rain', 'snow'] as const)('%s emits from above the viewport, freezes on pause and destroys both pools', kind => {
  const configs: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig[] = []
  const pools: { emit: ReturnType<typeof vi.fn>; step: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }[] = []
  const scene = {
    textures: { exists: () => true },
    add: { particles: (_x: number, _y: number, _texture: string, config: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig) => {
      configs.push(config)
      const pool = { emit: vi.fn(), step: vi.fn(), destroy: vi.fn() }
      pools.push(pool)
      const emitter = { setDepth: () => emitter, setActive: () => emitter, setPosition: () => emitter,
        setRotation: () => emitter, setScale: () => emitter, setParticleLifespan: vi.fn(),
        emitParticleAt: pool.emit, preUpdate: pool.step, destroy: pool.destroy }
      return emitter
    } },
  } as unknown as Phaser.Scene
  const camera = { width: 800, height: 400, zoom: 2, scrollX: 10, scrollY: 20 } as Phaser.Cameras.Scene2D.Camera
  const rain = new FallingPrecipitation(scene, 1, 'high', true, kind)
  expect(configs.map(config => config.frame)).toEqual(['__BASE', '__BASE'])
  rain.render(camera, 1, 0, 0)
  const seeded = pools.map(pool => pool.emit.mock.calls.length)
  expect(seeded.every(count => count > 0)).toBe(true)
  rain.render(camera, 1, 0, 0)
  expect(pools.map(pool => pool.emit.mock.calls.length)).toEqual(seeded)
  rain.render(camera, 1, 1, .1)
  for (const [i, pool] of pools.entries()) {
    expect(pool.step).toHaveBeenCalledWith(0, 100)
    expect(pool.emit.mock.calls.length).toBeGreaterThan(seeded[i] ?? 0)
    expect(pool.emit.mock.calls.slice(seeded[i]).every(call => call[1] === -235)).toBe(true)
  }
  rain.destroy()
  expect(pools.every(pool => pool.destroy.mock.calls.length === 1)).toBe(true)
})
