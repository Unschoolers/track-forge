import { describe, expect, it } from 'vitest'
import {
  advanceRaceEffects,
  createRaceEffectsState,
} from '@/domain/race/effects'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createRace } from '@/domain/race/raceFactory'

const track = createStarterTrack(asTrackId('effects'), 1)
const path = buildRoadPath(track.points, track.terrain)

function vehicles() {
  const race = createRace({
    path,
    playerCar: 'blue',
    difficulty: 'normal',
    laps: 3,
  })
  return race.vehicles.map((vehicle, index) => ({
    ...vehicle,
    speed: index === 0 ? 140 : 80,
    vx: 100,
    slip: index === 0 ? 55 : 0,
    braking: index === 0,
    currentSurface: index === 0 ? ('dirt' as const) : vehicle.currentSurface,
  }))
}

describe('race effects', () => {
  it('emits surface dust and skids instead of smoke on loose ground', () => {
    const next = advanceRaceEffects(
      createRaceEffectsState(),
      vehicles(),
      [],
      0.033,
      { random: { next: () => 0 } },
    )

    expect(new Set(next.particles.map(({ kind }) => kind))).toEqual(
      new Set(['dirt']),
    )
    expect(next.skids).toHaveLength(2)
  })

  it('emits smoke on asphalt and snow powder on sliding ice', () => {
    const player = vehicles()[0]
    if (!player) throw new Error('Missing player fixture')
    for (const [currentSurface, kind] of [['street', 'tire-smoke'], ['ice', 'ice']] as const) {
      const next = advanceRaceEffects(createRaceEffectsState(), [{ ...player, currentSurface }], [], 1 / 60, { random: { next: () => 0 } })
      expect(next.particles.map(item => item.kind)).toEqual([kind])
    }
  })

  it('places wind at the side and scales with speed without extra random draws', () => {
    const player = vehicles()[0]
    if (!player) throw new Error('Missing player fixture')
    const sample = (speed: number) => {
      let draws = 0
      const result = advanceRaceEffects(createRaceEffectsState(), [{ ...player, x: 0, y: 0, angle: 0, vx: speed, vy: 0, speed, braking: false, slip: 0, currentSurface: 'street' }], [], 1 / 60, { random: { next: () => { draws++; return 0 } } })
      expect(draws).toBe(3)
      return result.particles.find(p => p.kind === 'speed-line')
    }
    const slow = sample(220), fast = sample(340)
    expect(Math.abs(slow?.y ?? 0)).toBeGreaterThan(10)
    expect(fast?.size).toBeGreaterThan(slow?.size ?? 0)
    expect(fast?.vx).toBeLessThan(slow?.vx ?? 0)
  })

  it('splashes at water contact, not the recovered vehicle position', () => {
    const next = advanceRaceEffects(createRaceEffectsState(), [], [{ type: 'vehicle-recovered', reason: 'water', x: 12, y: 34 }], 1 / 60, { random: { next: () => 1 } })
    expect(next.particles).toHaveLength(9)
    const drops = next.particles.filter(p => p.kind === 'water')
    expect(drops).toHaveLength(8)
    expect(drops.every(p => p.x === 12 && p.y === 34 && Math.hypot(p.vx, p.vy) > 30)).toBe(true)
    expect(next.particles.find(p => p.kind === 'water-ripple')).toMatchObject({ x: 12, y: 34, vx: 0, vy: 0, life: .65 })
  })

  it('tracks the left and right rear tires independently through a turn', () => {
    const player = vehicles()[0]
    if (!player) throw new Error('Missing player fixture')
    const car = { ...player, x: 0, y: 0, angle: 0, vx: 100, vy: 0, currentSurface: 'street' as const }
    const first = advanceRaceEffects(createRaceEffectsState(), [car], [], 1 / 60, { random: { next: () => 0 } })
    expect(first.skids.map(mark => mark.end)).toEqual([{ x: -10, y: -7 }, { x: -10, y: 7 }])
    const second = advanceRaceEffects(first, [{ ...car, x: 2, angle: 0.1 }], [], 1 / 60, { random: { next: () => 0 } })
    const pair = second.skids.slice(-2)
    expect(pair.map(mark => mark.start)).toEqual(first.skids.map(mark => mark.end))
    const [left, right] = pair
    if (!left || !right) throw new Error('Missing rear tire pair')
    expect(Math.hypot(left.end.x - right.end.x, left.end.y - right.end.y)).toBeCloseTo(14)
    const recovered = advanceRaceEffects(second, [{ ...car, x: 1000 }], [{ type: 'vehicle-recovered', vehicleId: car.id }], 1 / 60, { random: { next: () => 0 } })
    expect(recovered.skids).toHaveLength(second.skids.length)
  })

  it('keeps both brake marks on the bridge after a rival leaves the view', () => {
    const rival = vehicles().find(car => !car.player)
    if (!rival) throw new Error('Missing rival fixture')
    const first = advanceRaceEffects(createRaceEffectsState(), [
      { ...rival, currentSurface: 'street', braking: true },
    ], [], 1 / 60, { random: { next: () => 0 }, isRaised: () => true })
    const later = advanceRaceEffects(first, [], [], .5, { random: { next: () => 0 } })
    expect(first.skids).toHaveLength(2)
    expect(later.skids).toEqual(first.skids.map(mark => ({ ...mark, raised: true, life: mark.life - .5 })))
  })

  it('keeps effects on their birth layer when a car changes elevation', () => {
    const player = vehicles()[0]
    if (!player) throw new Error('Missing player fixture')
    const first = advanceRaceEffects(createRaceEffectsState(), [player], [], 1 / 60, { random: { next: () => 0 }, tick: 0, isRaised: () => true })
    expect(first.particles.every(p => p.raised)).toBe(true)
    expect(first.skids.every(mark => mark.raised)).toBe(true)
    const second = advanceRaceEffects(first, [{ ...player, x: player.x + 1 }], [], 1 / 60, { random: { next: () => 0 }, tick: 1, isRaised: () => false })
    expect(second.particles.map(p => Boolean(p.raised))).toEqual([true, false])
    expect(second.skids.map(mark => Boolean(mark.raised))).toEqual([true, true, false, false])
  })

  it('expires descriptors and bounds retained arrays', () => {
    let effects = createRaceEffectsState()
    for (let index = 0; index < 300; index += 1) {
      effects = advanceRaceEffects(
        effects,
        vehicles(),
        [],
        0.001,
        { random: { next: () => 0 } },
      )
    }
    expect(effects.particles.length).toBeLessThanOrEqual(180)
    expect(effects.skids.length).toBeLessThanOrEqual(240)

    const expired = advanceRaceEffects(
      effects,
      [],
      [],
      5,
      { random: { next: () => 1 } },
    )
    expect(expired.particles).toHaveLength(0)
    expect(expired.skids).toHaveLength(0)
  })
})

it('emits a bounded cosmetic exhaust and spark pair only on active boost ticks without drawing RNG', () => {
  const player = vehicles()[0]
  if (!player) throw new Error('Missing player fixture')
  const car = { ...player, currentSurface: 'street' as const, braking: false, slip: 0,
    speed: 140, angle: 0, x: 0, y: 0, vy: 0,
    driftBoost: { charge: 0, phase: 'active' as const, remainingTicks: 30 } }
  const random = { next: () => { throw new Error('Unexpected random draw') } }
  const sample = (tick: number) => advanceRaceEffects(createRaceEffectsState(), [car], [], 1 / 60, { random, tick, isRaised: () => true })
  expect(sample(6).particles.map(p => p.kind)).toEqual(['exhaust', 'spark'])
  expect(sample(6).particles.every(p => p.x < 0 && p.vx < 0 && p.raised)).toBe(true)
  expect(sample(7).particles).toEqual([])
  expect(advanceRaceEffects(createRaceEffectsState(), [{ ...car, driftBoost: { ...car.driftBoost, phase: 'ready' } }], [], 1 / 60, { random, tick: 6 }).particles).toEqual([])
})


it('preserves the actual source and asphalt flag when same-model cars leave marks on different decks', () => {
  const primary = vehicles().find(vehicle => vehicle.player)
  const rival = vehicles().find(vehicle => !vehicle.player)
  if (!primary || !rival) throw new Error('Missing tire effects fixtures')
  const local = { ...primary, currentSurface: 'street' as const, braking: false }
  const other = { ...rival, car: local.car, currentSurface: 'ice' as const, braking: true }
  const result = advanceRaceEffects(createRaceEffectsState(), [other, local], [], 1 / 60, {
    random: { next: () => 0 }, tick: 4, isRaised: vehicle => vehicle.id === local.id,
  })
  expect(result.skids.map(mark => [mark.vehicleId, mark.street, mark.raised])).toEqual([
    [other.id, undefined, undefined], [other.id, undefined, undefined],
    [local.id, true, true], [local.id, true, true],
  ])
  expect(result.particles.find(item => item.kind === 'tire-smoke')).toMatchObject({ vehicleId: local.id, drift: true, raised: true })
})

it('records asphalt braking and drift smoke sources without changing race RNG draws', () => {
  const player = vehicles().find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing player fixture')
  const car = { ...player, currentSurface: 'street' as const }
  let draws = 0
  const random = { next: () => { draws++; return 0 } }
  const before = createRaceEffectsState()
  const braking = advanceRaceEffects(before, [{ ...car, slip: 0 }], [], 1 / 60, { random, tick: 4 })
  const smoke = braking.particles.find(item => item.kind === 'tire-smoke')
  expect(smoke?.vehicleId).toBe(car.id)
  expect(smoke?.drift).toBeUndefined()
  expect(draws).toBe(2)
  const sliding = advanceRaceEffects(before, [{ ...car, braking: false }], [], 1 / 60, { random, tick: 4 })
  expect(sliding.particles.find(item => item.kind === 'tire-smoke')).toMatchObject({ vehicleId: car.id, drift: true })
  expect(draws).toBe(2)
})

it.each(['dirt', 'grass', 'ice'] as const)('preserves the RNG draw budget without emitting asphalt smoke when braking on %s', currentSurface => {
  const player = vehicles().find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing player fixture')
  let draws = 0
  const next = advanceRaceEffects(createRaceEffectsState(), [{ ...player, currentSurface, braking: true }], [], 1 / 60, {
    random: { next: () => { draws++; return .9 } }, tick: 4,
  })
  expect(next.particles.some(item => item.kind === 'tire-smoke')).toBe(false)
  expect(draws).toBe(3)
})

it('keeps the newest effects without mutating prior snapshots or assigning IDs to discarded births', () => {
  const particles = Array.from({ length: 181 }, (_, x) => ({
    kind: 'dirt' as const, x, y: 0, vx: 2, vy: 0, size: 1, life: 1, maxLife: 1,
    ...(x === 1 ? { emissionId: 9 } : {}),
  }))
  const skids = Array.from({ length: 241 }, (_, x) => ({
    start: { x, y: 0 }, end: { x, y: 1 }, width: 2, life: 1, maxLife: 1,
  }))
  const before = { particles, skids, nextEmissionId: 10, previousTires: {} }
  const next = advanceRaceEffects(before, [], [], .5, { random: { next: () => 0 } })
  expect(next.particles).toHaveLength(180)
  expect(next.particles[0]).toMatchObject({ x: 2, life: .5, emissionId: 9 })
  expect(next.particles[1]?.emissionId).toBe(10)
  expect(next.nextEmissionId).toBe(189)
  expect(next.skids).toHaveLength(240)
  expect(next.skids[0]).toMatchObject({ start: { x: 1 }, life: .5 })
  expect(before.particles[1]).toMatchObject({ x: 1, life: 1 })
  expect(before.skids[1]?.life).toBe(1)
})

it('ages mixed particles and tire marks without losing birth metadata or retaining expired slots', () => {
  const cars = vehicles().map((vehicle, index) => ({
    ...vehicle, speed: 245, braking: index !== 1, slip: 60,
    currentSurface: index < 2 ? 'street' as const : 'dirt' as const,
  }))
  const options = { random: { next: () => 0 }, tick: 4, isRaised: (car: { readonly id: string }) => car.id === cars[1]?.id }
  const born = advanceRaceEffects(createRaceEffectsState(), cars, [], 1 / 60, options)
  const snapshot = structuredClone(born)
  const dt = 0.2
  const aged = advanceRaceEffects(born, [], [], dt, options)
  expect(born).toStrictEqual(snapshot)
  expect(born.particles.some(item => item.raised && item.drift)).toBe(true)
  expect(born.particles.some(item => item.kind === 'dirt')).toBe(true)
  expect(aged.particles).toHaveLength(born.particles.length - 1)
  expect(aged.particles).toStrictEqual(born.particles.filter(item => item.life > dt).map(item => ({
    ...item, x: item.x + item.vx * dt, y: item.y + item.vy * dt, life: item.life - dt,
  })))
  expect(aged.skids).toStrictEqual(born.skids.map(item => ({ ...item, life: item.life - dt })))
  expect(aged.nextEmissionId).toBe(born.nextEmissionId)
})
