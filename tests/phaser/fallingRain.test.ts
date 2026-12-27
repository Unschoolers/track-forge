import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { FallingPrecipitation, RAIN_LAYERS, SNOW_LAYERS, snowInflow } from '@/phaser/rendering/fallingRain'

describe('weather particle quality budget', () => {
  it('keeps two falling rain layers on High and progressively reduces budgets', () => {
    const budget = (quality: keyof typeof RAIN_LAYERS) => RAIN_LAYERS[quality].reduce((total, layer) => total + layer.maxAlive, 0)
    expect(RAIN_LAYERS.high).toHaveLength(2)
    expect(budget('high')).toBe(440)
    expect(RAIN_LAYERS.medium).toHaveLength(1)
    expect(budget('medium')).toBe(160)
    expect(budget('low')).toBe(70)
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

it.each([
  { night: true, height: 37, halfWidth: 1.05, tail: 'rgba(165,205,240,.20)', peak: 'rgba(210,232,250,.69)' },
  { night: false, height: 44, halfWidth: 1.5, tail: 'rgba(165,205,240,.25)', peak: 'rgba(225,240,255,.95)' },
])('bakes a cached tapered rain mask (night=$night) without changing daylight art', ({ night, height, halfWidth, tail, peak }) => {
  const gradient = { addColorStop: vi.fn() }
  const context = {
    createLinearGradient: vi.fn(() => gradient), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), fill: vi.fn(),
  }
  const texture = { context, refresh: vi.fn() }
  const createCanvas = vi.fn(() => texture)
  const emitter = { setDepth: () => emitter, setActive: () => emitter, destroy: vi.fn() }
  const scene = {
    textures: { exists: () => false, createCanvas },
    add: { particles: () => emitter },
  } as unknown as Phaser.Scene
  const rain = new FallingPrecipitation(scene, 1, 'medium', night, 'rain')
  expect(createCanvas).toHaveBeenCalledOnce()
  expect(createCanvas).toHaveBeenCalledWith(expect.any(String), 5, height)
  expect(gradient.addColorStop).toHaveBeenCalledWith(.35, tail)
  expect(gradient.addColorStop).toHaveBeenCalledWith(.88, peak)
  expect(context.lineTo).toHaveBeenCalledWith(2.5 + halfWidth, height * .83)
  expect(context.lineTo).toHaveBeenCalledWith(2.5 - halfWidth, height * .83)
  expect(texture.refresh).toHaveBeenCalledOnce()
  rain.destroy()
})

it.each([
  { kind: 'rain', lighting: 'night', quality: 'high', budget: [280, 160] },
  { kind: 'snow', lighting: 'night', quality: 'high', budget: [640, 480] },
  { kind: 'rain', lighting: 'day', quality: 'medium', budget: [160] },
  { kind: 'rain', lighting: 'night', quality: 'medium', budget: [160] },
  { kind: 'snow', lighting: 'night', quality: 'medium', budget: [440] },
] as const)('$kind at $lighting emits at incoming viewport boundaries, freezes on pause and destroys its pools', ({ kind, lighting, quality, budget }) => {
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
  const rain = new FallingPrecipitation(scene, 1, quality, lighting === 'night', kind)
  expect(configs.map(config => config.frame)).toEqual(budget.map(() => '__BASE'))
  expect(configs.map(config => config.maxAliveParticles)).toEqual(budget)
  rain.render(camera, 1, 0, 0)
  const seeded = pools.map(pool => pool.emit.mock.calls.length)
  expect(seeded.every(count => count > 0)).toBe(true)
  if (kind === 'snow') {
    for (const config of configs) {
      expect(config.deathZone).toMatchObject({ type: 'onEnter' })
      const zone = config.deathZone as { source: { contains(x: number, y: number): boolean } }
      expect(zone.source.contains(0, 0)).toBe(false)
      expect(zone.source.contains(-408, 0)).toBe(false)
      expect(zone.source.contains(409, 0)).toBe(true)
      expect(zone.source.contains(0, 209)).toBe(true)
    }
  } else expect(configs.every(config => config.deathZone === undefined)).toBe(true)
  rain.render(camera, 1, 0, 0)
  expect(pools.map(pool => pool.emit.mock.calls.length)).toEqual(seeded)
  rain.render(camera, 1, 1, .1)
  for (const [i, pool] of pools.entries()) {
    expect(pool.step).toHaveBeenCalledWith(0, 100)
    expect(pool.emit.mock.calls.length).toBeGreaterThan(seeded[i] ?? 0)
    const births = pool.emit.mock.calls.slice(seeded[i])
    expect(births.every(call => kind === 'rain' ? call[1] === -235 : call[1] === -208 || call[0] === -408)).toBe(true)
    if (lighting === 'day') expect(births).toHaveLength(15)
  }
  rain.destroy()
  expect(pools.every(pool => pool.destroy.mock.calls.length === 1)).toBe(true)
})

it('preserves top and side snow flux without a large invisible emission area', () => {
  const width = 411, height = 891, wind = .8, overscan = height * 1.06
  const inflow = snowInflow(width, height, wind, overscan)
  expect(inflow.rateFactor).toBeLessThan(1)
  expect(inflow.rateFactor * inflow.topFraction).toBeCloseTo((width + 16) / (width + overscan))
  expect(inflow.rateFactor * (1 - inflow.topFraction)).toBeCloseTo(height * wind / (width + overscan))
})
