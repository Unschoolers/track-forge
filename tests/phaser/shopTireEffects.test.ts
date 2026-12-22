// @vitest-environment node
import type Phaser from 'phaser'
import { expect, it, vi } from 'vitest'
import type { RaceEffectsState, RaceParticle, SkidMark } from '@/domain/race/effects'
import { playerTireColors } from '@/phaser/rendering/playerTireColors'
import { raceParticleStyle } from '@/phaser/rendering/raceParticleStyle'
import { renderRaceEffects } from '@/phaser/rendering/raceEffectsRenderer'

const localId = 'local-racer'
const colors = playerTireColors(localId, { car: 'blue', streaks: 'gold', smoke: 'violet' })
const smoke: RaceParticle = { kind: 'tire-smoke', vehicleId: localId, drift: true,
  x: 0, y: 0, vx: 0, vy: 0, life: 1, maxLife: 1, size: 2 }
const skid: SkidMark = { vehicleId: localId, street: true,
  start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, width: 1, life: 1, maxLife: 1 }

it('widens the colored drift plume without enlarging dust, normal braking smoke or another driver’s smoke', () => {
  const normal = raceParticleStyle(smoke)
  const colored = raceParticleStyle(smoke, false, colors)
  expect(colored.size).toBeGreaterThan(normal.size)
  expect(colored.opacity).toBeGreaterThan(normal.opacity)
  const { drift, ...braking } = smoke
  expect(drift).toBe(true)
  expect(raceParticleStyle(braking, false, colors)).toEqual(normal)
  expect(raceParticleStyle({ ...smoke, vehicleId: 'other' }, false, colors)).toEqual(normal)
  expect(raceParticleStyle({ ...smoke, kind: 'dirt' }, false, colors)).toEqual(raceParticleStyle({ ...smoke, kind: 'dirt' }))
})

it('resolves only equipped slots for a local vehicle and keeps the other slot in a trial', () => {
  const equipped = { car: 'blue', streaks: 'gold', smoke: 'violet' } as const
  expect(playerTireColors(undefined, equipped)).toBeUndefined()
  expect(playerTireColors(localId, { car: 'blue' })).toBeUndefined()
  expect(playerTireColors(localId, equipped, { car: 'blue', smoke: 'turquoise' })).toEqual({
    vehicleId: localId, streaks: 0xdca741, smoke: 0x37dfd4,
  })
})

it('colors only the local street streak and drift smoke, preserving both birth layers in graphics mode', () => {
  const graphics = { lineStyle: vi.fn(), lineBetween: vi.fn(), fillStyle: vi.fn(), fillCircle: vi.fn() }
  const neutralSkid: SkidMark = { vehicleId: localId, start: skid.start, end: skid.end, width: 1, life: 1, maxLife: 1 }
  const brakingSmoke: RaceParticle = { kind: 'tire-smoke', vehicleId: localId, x: 0, y: 0, vx: 0, vy: 0, life: 1, maxLife: 1, size: 2 }
  const effects: RaceEffectsState = {
    skids: [skid, { ...skid, vehicleId: 'same-model-rival' }, neutralSkid, { ...skid, raised: true }],
    particles: [smoke, { ...smoke, vehicleId: 'replay-ghost' }, brakingSmoke,
      { ...smoke, kind: 'exhaust' }, { ...smoke, raised: true }],
    previousTires: {},
  }
  const target = graphics as unknown as Phaser.GameObjects.Graphics
  renderRaceEffects(target, effects, { tireColors: colors })
  expect(graphics.lineStyle.mock.calls.map(call => call[1])).toEqual([0xdca741, 0x15191e, 0x15191e])
  expect(graphics.fillStyle.mock.calls.map(call => call[0])).toEqual([0xa65bdf, 0xb9c0c8, 0xb9c0c8, 0xd1d5df])
  graphics.lineStyle.mockClear()
  graphics.fillStyle.mockClear()
  renderRaceEffects(target, effects, { raised: true, tireColors: colors })
  expect(graphics.lineStyle.mock.calls.map(call => call[1])).toEqual([0xdca741])
  expect(graphics.fillStyle.mock.calls.map(call => call[0])).toEqual([0xa65bdf])
})
