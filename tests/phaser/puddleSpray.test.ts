import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { PuddleSpray, SPRAY_PROFILES, WheelMaterialSpray, SNOW_SPRAY_PROFILES } from '@/phaser/rendering/puddleSpray'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createRace } from '@/domain/race/raceFactory'

const geometry = buildTrackGeometry({
  routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
  points: [{ x: -300, y: 0, surface: 'street' }, { x: 300, y: 0, surface: 'street' }],
})
const race = createRace({ path: geometry.path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
const player = race.vehicles.find(vehicle => vehicle.player)
if (!player) throw new Error('Missing spray fixture player')
const wet = { ...player, x: 0, y: 0, angle: 0, grounded: true, currentSurface: 'street' as const,
  speed: 240, pathIndex: 50, structureRunId: null, finishedAt: null }

function fixture(quality: 'high' | 'medium', snow = false) {
  const births: { x: number; y: number; velocityX: number; velocityY: number }[] = []
  const configs: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig[] = []
  const step = vi.fn(), destroy = vi.fn(), lifespan = vi.fn(), depth = vi.fn()
  const emitter = {
    setDepth: (value: number) => { depth(value); return emitter }, setActive: () => emitter, preUpdate: step, destroy,
    setParticleLifespan: lifespan, getAliveParticleCount: () => births.length,
    emitParticleAt: (x: number, y: number) => {
      const particle = { x, y, velocityX: 0, velocityY: 0 }
      births.push(particle)
      return particle
    },
  }
  const scene = {
    textures: { exists: () => true },
    add: { particles: (_x: number, _y: number, _key: string, config: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig) => {
      configs.push(config)
      return emitter
    } },
  } as unknown as Phaser.Scene
  const spray = snow ? new WheelMaterialSpray(scene, geometry, quality, false, { kind: 'snow', coverage: point => Math.abs(point.x) < 25 ? 1 : 0 }) : new PuddleSpray(scene, geometry, quality, false)
  return { spray, births, configs, step, destroy, lifespan, depth }
}

describe('native puddle spray', () => {
  it('bakes one fully feathered oval gradient instead of clipping a radial highlight into a petal', () => {
    const gradient = { addColorStop: vi.fn() }
    const context = { save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
      createRadialGradient: vi.fn(() => gradient), fillRect: vi.fn() }
    const texture = { context, refresh: vi.fn() }
    const createCanvas = vi.fn(() => texture)
    const emitter = { setDepth: () => emitter, setActive: () => emitter, destroy: vi.fn() }
    const scene = {
      textures: { exists: () => false, createCanvas },
      add: { particles: () => emitter },
    } as unknown as Phaser.Scene
    const spray = new PuddleSpray(scene, geometry, 'medium', true)
    expect(createCanvas).toHaveBeenCalledWith(expect.any(String), 24, 16)
    expect(context.scale).toHaveBeenCalledWith(1, .6)
    expect(context.createRadialGradient).toHaveBeenCalledWith(0, 0, 0, 0, 0, 11)
    expect(gradient.addColorStop).toHaveBeenCalledWith(0, 'rgba(229,246,255,.81)')
    expect(gradient.addColorStop).toHaveBeenCalledWith(1, 'rgba(174,212,232,0)')
    expect(context.fillRect).toHaveBeenCalledWith(-11, -11, 22, 22)
    expect(texture.refresh).toHaveBeenCalledOnce()
    spray.destroy()
  })

  it('uses one bounded native emitter with a fixed frame, speed-scaled sideways jets and a pause-aware clock', () => {
    const { spray, births, configs, step, destroy } = fixture('high')
    expect(configs).toHaveLength(1)
    expect(configs[0]).toMatchObject({ frame: '__BASE', emitting: false, maxAliveParticles: 112, reserve: 112 })
    spray.render([wet], .016)
    const count = births.length
    expect(count).toBeGreaterThanOrEqual(10)
    expect(births.every(p => p.velocityX < 0 && p.y * p.velocityY > 0)).toBe(true)
    expect(births.some(p => Math.abs(p.velocityY) > 70)).toBe(true)
    spray.render([wet], 0)
    expect(step).toHaveBeenCalledTimes(1)
    expect(births).toHaveLength(count)
    spray.render([wet], .01)
    expect(births).toHaveLength(count)
    spray.render([wet], .1)
    expect(births.length).toBeGreaterThan(count)
    spray.render([{ ...wet, grounded: false }], .1)
    const before = births.length
    spray.render([wet], .016)
    expect(births.length - before).toBe(count)
    for (let i = 0; i < 100; i++) spray.render([wet], .1)
    expect(births.length).toBeLessThanOrEqual(SPRAY_PROFILES.high.maxAlive)
    spray.destroy()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('uses a smaller pool and no births when not touching a puddle', () => {
    const { spray, births, configs, depth } = fixture('medium')
    expect(configs[0]?.maxAliveParticles).toBe(48)
    expect(depth.mock.calls[0]?.[0]).toBeLessThan(WORLD_RENDER_DEPTH.lowerVehicle)
    expect(depth.mock.calls[0]?.[0]).toBeGreaterThan(WORLD_RENDER_DEPTH.road)
    spray.render([{ ...wet, x: -75, pathIndex: 38 }], .1)
    spray.render([{ ...wet, currentSurface: 'dirt' }], .1)
    spray.render([{ ...wet, speed: 0 }], .1)
    expect(births).toEqual([])
    spray.render([wet], .016)
    expect(births.length).toBeGreaterThan(0)
    expect(births.length).toBeLessThanOrEqual(12)
    spray.destroy()
  })
})

describe('snow powder contact', () => {
  it('bursts on snow entry, trails only on coverage, pauses, and respects the bounded pool', () => {
    const { spray, births, configs, lifespan, step, destroy, depth } = fixture('high', true)
    expect(depth.mock.calls[0]?.[0]).toBeLessThan(WORLD_RENDER_DEPTH.lowerVehicle)
    expect(depth.mock.calls[0]?.[0]).toBeGreaterThan(WORLD_RENDER_DEPTH.road)
    expect(configs[0]?.maxAliveParticles).toBe(SNOW_SPRAY_PROFILES.high.maxAlive)
    spray.render([{ ...wet, x: -75, pathIndex: 38 }], .1)
    spray.render([{ ...wet, grounded: false }], .1)
    spray.render([{ ...wet, structureRunId: 'deck' }], .1)
    expect(births).toEqual([])
    spray.render([{ ...wet, slip: 0 }], .016)
    const first = births.length
    expect(first).toBeGreaterThanOrEqual(16)
    expect(lifespan.mock.calls.every(call => call[0] >= 450 && call[0] <= 950)).toBe(true)
    const steps = step.mock.calls.length
    spray.render([wet], 0)
    expect(step.mock.calls).toHaveLength(steps)
    expect(births).toHaveLength(first)
    spray.render([{ ...wet, x: -75, pathIndex: 38 }], .1)
    expect(births).toHaveLength(first)
    spray.render([wet], .016)
    expect(births.length).toBeGreaterThan(first)
    for (let i = 0; i < 100; i++) spray.render([wet], .1)
    expect(births.length).toBeLessThanOrEqual(SNOW_SPRAY_PROFILES.high.maxAlive)
    spray.destroy()
    expect(destroy).toHaveBeenCalledOnce()
  })
  it('increases lateral powder velocity during drift without changing water behavior', () => {
    const normal = fixture('medium', true)
    const drifting = fixture('medium', true)
    normal.spray.render([{ ...wet, slip: 0 }], .016)
    drifting.spray.render([{ ...wet, slip: 60 }], .016)
    expect(normal.births.length).toBeGreaterThan(0)
    expect(Math.max(...drifting.births.map(p => Math.abs(p.velocityY)))).toBeGreaterThan(Math.max(...normal.births.map(p => Math.abs(p.velocityY))))
    normal.spray.destroy()
    drifting.spray.destroy()
  })
})
