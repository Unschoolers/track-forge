import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { PuddleSpray, SPRAY_PROFILES } from '@/phaser/rendering/puddleSpray'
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

function fixture(quality: 'high' | 'medium') {
  const births: { x: number; y: number; velocityX: number; velocityY: number }[] = []
  const configs: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig[] = []
  const step = vi.fn(), destroy = vi.fn()
  const emitter = {
    setDepth: () => emitter, setActive: () => emitter, preUpdate: step, destroy,
    setParticleLifespan: vi.fn(), getAliveParticleCount: () => births.length,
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
  return { spray: new PuddleSpray(scene, geometry, quality, false), births, configs, step, destroy }
}

describe('native puddle spray', () => {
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
    const { spray, births, configs } = fixture('medium')
    expect(configs[0]?.maxAliveParticles).toBe(48)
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
