import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { NativeRaceParticles, ParticleEmissionCursor } from '@/phaser/rendering/nativeRaceParticles'
import { raceParticleStyle } from '@/phaser/rendering/raceParticleStyle'
import type { RaceParticle } from '@/domain/race/effects'

const particle = (emissionId: number): RaceParticle => ({
  emissionId, kind: 'dirt', x: 0, y: 0, vx: 1, vy: 2, life: 0.5, maxLife: 0.5, size: 4,
})

describe('native race particle emissions', () => {
  it('emits each live descriptor once even when several ticks pass between draws', () => {
    const cursor = new ParticleEmissionCursor()
    const state = (...particles: RaceParticle[]) => ({ particles, skids: [], previousTires: {} })
    expect(cursor.update(state(particle(0)))).toEqual([particle(0)])
    expect(cursor.update(state({ ...particle(0), life: 0.3 }, particle(1), particle(2)))).toEqual([particle(1), particle(2)])
    expect(cursor.update(state(particle(1), particle(2)))).toEqual([])
    const wind = { ...particle(3), kind: 'speed-line' as const }
    expect(cursor.update(state(wind))).toEqual([wind])
    expect(cursor.update(state(wind))).toEqual([])
  })

  it('advances live particles on both 120 Hz display frames without duplicate births or paused motion', () => {
    const updates: number[] = []
    const emit = vi.fn(() => ({ velocityX: 0, velocityY: 0 }))
    const scene = {
      textures: { exists: () => true },
      add: { particles: () => {
        let alive = false
        const emitter = {
          setDepth: () => emitter, setActive: () => emitter, setParticleLifespan: vi.fn(), setParticleTint: vi.fn(), destroy: vi.fn(),
          getAliveParticleCount: () => Number(alive),
          preUpdate: (_time: number, delta: number) => updates.push(delta),
          emitParticleAt: () => { alive = true; return emit() },
        }
        return emitter
      } },
    } as unknown as Phaser.Scene
    const native = new NativeRaceParticles(scene, 6)
    const effects = { particles: [particle(2)], skids: [], previousTires: {} }
    native.render(effects, 0)
    native.render(effects, 1 / 120)
    native.render(effects, 1 / 120)
    native.render(effects, 1 / 60)
    expect(emit).toHaveBeenCalledOnce()
    expect(updates).toHaveLength(2)
    expect(updates[0]).toBeCloseTo(1000 / 120)
    expect(updates[1]).toBeCloseTo(1000 / 120)
    native.destroy()
  })
})

describe('subtle particle appearance', () => {
  it('uses occasional debris on dirt, powder on ice and only soft sand on desert', () => {
    expect(raceParticleStyle(particle(0)).shape).toBe('debris')
    expect(raceParticleStyle(particle(1)).shape).toBe('puff')
    expect(raceParticleStyle(particle(0), true).shape).toBe('puff')
    expect(raceParticleStyle({ ...particle(0), kind: 'ice' }).shape).toBe('puff')
    expect(raceParticleStyle({ ...particle(0), kind: 'speed-line' }).shape).toBe('wind')
  })
})

describe('native particle pool lifetime', () => {
  it.each([[false, 180], [true, 90]] as const)('caps live particles and keeps emitting after pooled particles expire (low=%s)', (low, budget) => {
    const configs: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig[] = []
    const emissions: ReturnType<typeof vi.fn>[] = []
    const scene = {
      textures: { exists: () => true },
      add: { particles: (_x: number, _y: number, _texture: string, config: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig) => {
        configs.push(config)
        const emit = vi.fn(() => ({ velocityX: 0, velocityY: 0 }))
        emissions.push(emit)
        const emitter = { setDepth: () => emitter, setActive: () => emitter, preUpdate: vi.fn(),
          setParticleLifespan: vi.fn(), setParticleTint: vi.fn(), getAliveParticleCount: () => 0, emitParticleAt: emit, destroy: vi.fn() }
        return emitter
      } },
    } as unknown as Phaser.Scene
    const native = new NativeRaceParticles(scene, 25, false, low)
    expect(configs.every(config => config.maxParticles === undefined)).toBe(true)
    expect(configs.reduce((sum, config) => sum + (config.maxAliveParticles ?? 0), 0)).toBe(budget)
    // Repeated unique births after the original hard-cap count would have been reached.
    for (let tick = 0; tick < 160; tick++) {
      native.render({ particles: [{ ...particle(tick * 10 + 2), kind: 'dirt' }], skids: [], previousTires: {} }, tick)
    }
    expect(emissions[0]).toHaveBeenCalledTimes(160)
    native.destroy()
  })
})

it('routes raised births above the deck without doubling the live shape budget', () => {
  const pools: { depth: number; alive: number; emit: ReturnType<typeof vi.fn> }[] = []
  const scene = {
    textures: { exists: () => true },
    add: { particles: () => {
      const pool = { depth: 0, alive: 0, emit: vi.fn(() => { pool.alive++; return { velocityX: 0, velocityY: 0 } }) }
      pools.push(pool)
      const emitter = { setDepth: (depth: number) => { pool.depth = depth; return emitter }, setActive: () => emitter,
        preUpdate: vi.fn(), setParticleLifespan: vi.fn(), setParticleTint: vi.fn(),
        getAliveParticleCount: () => pool.alive, emitParticleAt: pool.emit, destroy: vi.fn() }
      return emitter
    } },
  } as unknown as Phaser.Scene
  const native = new NativeRaceParticles(scene, 6, false, false, 16)
  const births: RaceParticle[] = Array.from({ length: 150 }, (_, i) => ({
    ...particle(i), kind: 'tire-smoke', ...(i % 2 === 0 ? { raised: true as const } : {}),
  }))
  native.render({ particles: births, skids: [], previousTires: {} }, 0)
  expect(pools.filter(pool => pool.depth === 16)).toHaveLength(1)
  expect(pools.filter(pool => pool.depth === 16).reduce((sum, pool) => sum + pool.alive, 0)).toBe(58)
  expect(pools.reduce((sum, pool) => sum + pool.alive, 0)).toBe(116)
  native.destroy()
})

it.each([false, true])('keeps cloud lifetime and drift quality-aware (low=%s)', low => {
  const lifetimes: number[] = []
  const velocities: { velocityX: number; velocityY: number }[] = []
  const scene = {
    textures: { exists: () => true },
    add: { particles: () => {
      const emitter = { setDepth: () => emitter, setActive: () => emitter,
        preUpdate: vi.fn(), setParticleTint: vi.fn(), getAliveParticleCount: () => 0,
        setParticleLifespan: (life: number) => { lifetimes.push(life) },
        emitParticleAt: () => {
          const velocity = { velocityX: 0, velocityY: 0 }
          velocities.push(velocity)
          return velocity
        }, destroy: vi.fn() }
      return emitter
    } },
  } as unknown as Phaser.Scene
  const native = new NativeRaceParticles(scene, 6, false, low)
  native.render({ particles: [{ ...particle(2), kind: 'tire-smoke' }], skids: [], previousTires: {} }, 0)
  expect(lifetimes).toEqual([low ? 500 : 825])
  if (low) expect(velocities).toEqual([{ velocityX: 1, velocityY: 2 }])
  else {
    expect(velocities).toHaveLength(1)
    expect(velocities[0]).not.toEqual({ velocityX: 1, velocityY: 2 })
  }
  native.destroy()
})

it('uses dedicated visual shapes for water and sparks while retaining snow powder', () => {
  expect(raceParticleStyle({ ...particle(2), kind: 'water' }).shape).toBe('droplet')
  expect(raceParticleStyle({ ...particle(2), kind: 'water-ripple' }).growth).toBe(4)
  expect(raceParticleStyle({ ...particle(2), kind: 'water-ripple' }).shape).toBe('ripple')
  expect(raceParticleStyle({ ...particle(3), kind: 'ice' }).shape).toBe('debris')
  expect(raceParticleStyle({ ...particle(2), kind: 'exhaust' }).shape).toBe('puff')
  expect(raceParticleStyle({ ...particle(2), kind: 'spark' }).shape).toBe('spark')
})


it.each([false, true])('keeps native braking and drift smoke tint local at both birth depths and graphics qualities (low=%s)', low => {
  const births: { color: number; depth: number }[] = []
  const scene = {
    textures: { exists: () => true },
    add: { particles: () => {
      let color = 0
      let depth = 0
      const emitter = {
        setDepth(value: number) { depth = value; return emitter },
        setActive: () => emitter, preUpdate: vi.fn(), setParticleLifespan: vi.fn(), getAliveParticleCount: () => 0,
        setParticleTint(value: number) { color = value },
        emitParticleAt() { births.push({ color, depth }); return { velocityX: 0, velocityY: 0 } },
        destroy: vi.fn(),
      }
      return emitter
    } },
  } as unknown as Phaser.Scene
  const native = new NativeRaceParticles(scene, 6, false, low, 16)
  const particles: RaceParticle[] = [
    { ...particle(2), kind: 'tire-smoke', vehicleId: 'local', drift: true, raised: true },
    { ...particle(4), kind: 'tire-smoke', vehicleId: 'same-model-rival', drift: true, raised: true },
    { ...particle(6), kind: 'tire-smoke', vehicleId: 'local' },
    { ...particle(8), kind: 'tire-smoke', vehicleId: 'local', drift: true },
    { ...particle(10), kind: 'tire-smoke', vehicleId: 'same-model-rival' },
  ]
  const effects = { particles, skids: [], previousTires: {} }
  const colors = { vehicleId: 'local', smoke: 0xa65bdf, streaks: undefined }
  native.render(effects, 1, colors)
  native.render(effects, 1, colors)
  expect(births).toEqual([
    { color: 0xa65bdf, depth: 16 }, { color: 0xb9c0c8, depth: 16 },
    { color: 0xa65bdf, depth: 6 }, { color: 0xa65bdf, depth: 6 },
    { color: 0xb9c0c8, depth: 6 },
  ])
  native.destroy()
})

it('shares puff pools with Nearby smoke and reserves room for local effects across both decks', () => {
  const pools: { depth: number; alive: number }[] = []
  const scene = {
    textures: { exists: () => true },
    add: { particles: () => {
      const pool = { depth: 0, alive: 0 }
      pools.push(pool)
      const emitter = { setDepth: (depth: number) => { pool.depth = depth; return emitter }, setActive: () => emitter,
        preUpdate: vi.fn(), setParticleLifespan: vi.fn(), setParticleTint: vi.fn(),
        getAliveParticleCount: () => pool.alive, emitParticleAt: () => { pool.alive++; return { velocityX: 0, velocityY: 0 } },
        destroy: vi.fn() }
      return emitter
    } },
  } as unknown as Phaser.Scene
  const native = new NativeRaceParticles(scene, 6, false, false, 16)
  const smoke = (id: number): RaceParticle => ({ ...particle(id), kind: 'tire-smoke', ...(id % 2 ? { raised: true } : {}) })
  native.renderNearbySmoke(Array.from({ length: 150 }, (_, i) => ({ particle: smoke(i), colors: undefined })))
  const alive = () => pools.reduce((sum, pool) => sum + pool.alive, 0)
  expect(alive()).toBe(87)
  expect(pools.filter(pool => pool.depth === 16)).toHaveLength(1)
  native.render({ particles: Array.from({ length: 50 }, (_, i) => smoke(i)), skids: [], previousTires: {} }, 0)
  expect(alive()).toBe(116)
  native.destroy()
})
