import { driverRaceFacts } from '@/application/progression/driverRaceFacts'
import { questEventForRace } from '@/application/progression/questService'
import { requireFixture } from '../fixtures/requireFixture'
import { decodeCreatorGhostChallenge } from '@/domain/track/creatorGhostChallenge'
import { createPlayerTuning } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { describe, expect, it } from 'vitest'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { ghostPoseAt, ghostRaceKey, type GhostFrame } from '@/application/race/ghostReplay'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
import { RaceSession } from '@/application/race/raceSession'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { KeyValueStore } from '@/application/ports/storage'

const track = createStarterTrack(asTrackId('ghost-track'), 42)
const setup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 1 }
const frames: GhostFrame[] = [
  { t: 0, x: 0, y: 0, z: 0, angle: Math.PI - 0.1, structureRunId: null },
  { t: 1, x: 20, y: 0, z: 10, angle: -Math.PI + 0.1, structureRunId: 'bridge' },
]
it('matches uncached replay samples after cuts, clock reversals and switching runs', () => {
  const cursor = { index: 1 }
  const sequence = Array.from({ length: 20 }, (_, index) => ({
    t: index / 10, x: index, y: 0, z: 0, angle: index / 2, structureRunId: null, cut: index === 7,
  }))
  const first = { car: 'blue' as const, time: 2, frames: sequence }
  const replacement = { car: 'red' as const, time: 1, frames }
  for (const time of [0.2, 0.21, 0.29, 0.3, 0.31, 0.69, 0.7, 0.71, 0.1, 1.9, 2, 2.1]) {
    expect(ghostPoseAt(first, time, cursor)).toStrictEqual(ghostPoseAt(first, time))
  }
  expect(ghostPoseAt(replacement, 0.5, cursor)).toStrictEqual(ghostPoseAt(replacement, 0.5))
})

function memory(): KeyValueStore {
  const data = new Map<string, string>()
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => { data.set(key, value); return true },
    remove: (key) => data.delete(key),
  }
}

describe('personal-best ghost replay', () => {
  it.each([
    [-0.1, 1], [0.1, 1], [0, 0.5], [0, 2], [0, 0], [0, 0.8, 0.4, 1],
  ])('rejects an invalid replay timeline %j on record and load', (...times) => {
    const storage = memory()
    const store = new BrowserGhostRepository(storage)
    const invalid = times.map((t) => ({ ...requireFixture(frames[0]), t }))
    expect(store.record(track, setup, 1, invalid)).toBe(false)
    storage.set('trackforge-ghost-runs-v2', JSON.stringify({
      [ghostRaceKey(track, setup)]: { car: 'blue', time: 1, frames: invalid },
    }))
    expect(store.load(track, setup)).toBeNull()
  })

  it('interpolates position and wrapped heading, then disappears after finishing', () => {
    const run = { car: 'blue' as const, time: 1, frames }
    const pose = ghostPoseAt(run, 0.5)
    expect(pose?.x).toBeCloseTo(10)
    expect(pose?.z).toBeCloseTo(5)
    expect(Math.abs(pose?.angle ?? 0)).toBeCloseTo(Math.PI, 1)
    expect(ghostPoseAt(run, 1.01)).toBeNull()
  })
  it('keeps the fastest replay only for the same track revision and race setup', () => {
    const store = new BrowserGhostRepository(memory())
    expect(store.record(track, setup, 1, frames)).toBe(true)
    expect(store.record(track, setup, 2, frames)).toBe(false)
    expect(store.load(track, setup)?.time).toBe(1)
    expect(store.load({ ...track, updatedAt: track.updatedAt + 1 }, setup)).toBeNull()
    expect(store.load(track, { ...setup, laps: 2 })).toBeNull()
  })
  it('shares a single personal-best replay per color across tuning builds', () => {
    const storage = memory()
    const store = new BrowserGhostRepository(storage)
    const first = createPlayerTuning({ revision: 'garage-v3',
      allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 10, acceleration: 1, braking: 4 } })
    const second = createPlayerTuning({ revision: 'garage-v4',
      allocation: { ...DEFAULT_PLAYER_BUILDS.blue, handling: 10, braking: 1, acceleration: 4 } })
    const firstSetup = { ...setup, playerTuning: first }
    const secondSetup = { ...setup, playerTuning: second }
    expect(ghostRaceKey(track, firstSetup)).toBe(ghostRaceKey(track, setup))
    expect(ghostRaceKey(track, secondSetup)).toBe(ghostRaceKey(track, setup))
    expect(store.record(track, setup, 1, frames)).toBe(true)
    expect(store.record(track, firstSetup, 0.8, frames.map(frame => ({ ...frame, t: frame.t * 0.8 })))).toBe(true)
    expect(store.record(track, secondSetup, 1, frames)).toBe(false)
    expect(new BrowserGhostRepository(storage).load(track, secondSetup)).toMatchObject({ time: 0.8, playerTuning: first })
    expect(store.record(track, secondSetup, 0.6, frames.map(frame => ({ ...frame, t: frame.t * 0.6 })))).toBe(true)
    expect(new BrowserGhostRepository(storage).load(track, setup)).toMatchObject({ time: 0.6, playerTuning: second })
    expect(store.load(track, { ...setup, car: 'red' })).toBeNull()
  })
  it('classifies valid ghosts for the same layout and chooses the closest, then fastest setup', () => {
    const storage = memory()
    const store = new BrowserGhostRepository(storage)
    const run = (car: string, time: number) => ({ car, time, frames: [frames[0], { ...frames[1], t: time }] })
    const green = { ...setup, car: 'green' as const }
    const red = { ...setup, car: 'red' as const }
    storage.set('trackforge-ghost-runs-v2', JSON.stringify({
      [ghostRaceKey({ ...track, updatedAt: track.updatedAt + 1 }, setup)]: run('blue', 0.5),
      [ghostRaceKey({ ...track, start: { ...requireFixture(track.start), reversed: true } }, setup)]: run('blue', 0.5),
      [ghostRaceKey(track, green)]: run('green', 2),
      [ghostRaceKey(track, red)]: run('red', 1),
      [ghostRaceKey(track, setup)]: { car: 'blue', time: 1, frames: [] },
    }))
    expect(store.availableSetups(track)).toEqual(expect.arrayContaining([{ car: 'red', laps: 1 }, { car: 'green', laps: 1 }]))
    expect(store.availableSetups(track)).toHaveLength(2)
    expect(store.availableSetups({ ...track, updatedAt: track.updatedAt + 2 })).toEqual([])
    expect(store.availability(track, setup)).toEqual({ kind: 'different-setup', setup: { car: 'red', laps: 1 } })
    expect(store.availability({ ...track, updatedAt: track.updatedAt + 2 }, setup)).toEqual({ kind: 'none' })
    expect(store.record(track, setup, 1, frames)).toBe(true)
    expect(store.availability(track, setup)).toEqual({ kind: 'exact', time: 1 })
    expect(store.load(track, green)?.time).toBe(2)
  })
  it('captures a race finish and loads the best ghost on replay', () => {
    const store = new BrowserGhostRepository(memory())
    const step: RaceStep = (state) => ({
      state: {
        ...state, phase: 'finished', elapsed: 1,
        vehicles: state.vehicles.map((vehicle) =>
          vehicle.player
            ? { ...vehicle, x: vehicle.x + 10, finishedAt: 1, speed: 100 }
            : vehicle),
      },
      events: [{ type: 'race-finished', reason: 'finished' }],
    })
    let paint: 'silver' | 'cyan' = 'silver'
    const session = new RaceSession({
      ghostStore: store,
      captureAppearance: () => ({ paint, neonColor: 'cyan' }),
      scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
      random: { next: () => 0.5 },
      feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
      step,
    })
    const input = { steering: 0, throttle: 1, braking: false }
    session.start(track, setup)
    paint = 'cyan'
    session.advance(3.7, input)
    session.advance(1 / 60, input)
    expect(store.load(track, setup)?.frames.length).toBeGreaterThan(1)
    expect(store.load(track, setup)?.appearance).toEqual({ paint: 'silver', neonColor: 'cyan' })
    expect(session.creatorGhostChallenge(track, setup, true)?.appearance).toEqual({ paint: 'silver', neonColor: 'cyan' })
    session.start(track, { ...setup, mode: 'ghost', lighting: 'night' })
    expect(session.snapshot().setup?.lighting).toBe('night')
    expect(session.snapshot().ghost).not.toBeNull()
    expect(session.snapshot().ghost?.car).toBe('blue')
    expect(session.snapshot().ghost?.appearance).toEqual({ paint: 'silver', neonColor: 'cyan' })
    session.destroy()
  })
})

it('preserves legacy ghost keys across appearance changes and changes them for race edits', () => {
  const legacy = createStarterTrack(asTrackId('legacy-appearance'), 123)
  const setup = { car: 'blue' as const, laps: 3 }
  const appearance = { ...legacy, environmentId: 'desert' as const, scenery: [{ kind: 'desert-cactus' as const, x: 4, y: 7 }], updatedAt: 456, raceRevision: legacy.updatedAt }
  const store = new BrowserGhostRepository(memory())
  expect(store.record(legacy, setup, 1, frames)).toBe(true)
  expect(store.load(appearance, setup)?.time).toBe(1)
  expect(store.load({ ...appearance, raceRevision: 457 }, setup)).toBeNull()
  expect(ghostRaceKey(appearance, setup)).toBe(ghostRaceKey(legacy, setup))
  expect(ghostRaceKey({ ...appearance, raceRevision: 457 }, setup)).not.toBe(ghostRaceKey(legacy, setup))
})

describe('private cloud ghost roundtrip', () => {
  it.each(RACE_LAP_COUNTS)('restores a valid %i-lap ghost and preserves the fastest run', laps => {
    const raceSetup = { ...setup, laps }
    const source = new BrowserGhostRepository(memory())
    const storage = memory()
    const target = new BrowserGhostRepository(storage)
    const key = ghostRaceKey(track, raceSetup)
    expect(source.record(track, raceSetup, 1, frames)).toBe(true)
    expect(target.mergeCloudRun(key, JSON.parse(JSON.stringify(source.cloudRuns()[key])))).toBe(true)
    expect(new BrowserGhostRepository(storage).load(track, raceSetup)).toEqual(source.load(track, raceSetup))
    expect(target.mergeCloudRun(key, { car: 'blue', time: 2, frames: frames.map(frame => ({ ...frame, t: frame.t * 2 })) })).toBe(true)
    expect(target.load(track, raceSetup)?.time).toBe(1)
  })

  it.each(['0', '11', '01', '1.5', '1e0', ' 1', '-1', ''])('rejects an invalid lap suffix %j without changing the bank', laps => {
    const target = new BrowserGhostRepository(memory())
    const key = `${ghostRaceKey(track, setup).split('|').slice(0, -1).join('|')}|${laps}`
    expect(() => target.mergeCloudRun(key, { car: 'blue', time: 1, frames })).toThrow('Invalid cloud ghost')
    expect(target.cloudRuns()).toEqual({})
  })

  it('rejects a mismatched car, unsupported direction, or malformed replay', () => {
    const target = new BrowserGhostRepository(memory())
    const key = ghostRaceKey(track, setup)
    const run = { car: 'blue', time: 1, frames }
    expect(() => target.mergeCloudRun(key, { ...run, car: 'red' })).toThrow('Invalid cloud ghost')
    expect(() => target.mergeCloudRun(key.replace('|forward|', '|sideways|'), run)).toThrow('Invalid cloud ghost')
    expect(() => target.mergeCloudRun(key, { ...run, frames: [] })).toThrow('Invalid cloud ghost')
    expect(target.cloudRuns()).toEqual({})
  })
})

it('preserves skin and paint in shared replays and keeps legacy replays without appearance', () => {
  const legacy = { car: 'yellow', laps: 1, time: 1, frames }
  const appearance = { paint: 'black', skin: 'yellow:vintage', neonColor: 'red' }
  const decoded = decodeCreatorGhostChallenge({ ...legacy, appearance })
  expect(decoded?.appearance).toEqual(appearance)
  if (!decoded) throw new Error('Expected valid replay')
  expect(ghostPoseAt(decoded, 0)?.appearance).toEqual(appearance)
  expect(ghostPoseAt(decoded, .5)?.appearance).toEqual(appearance)
  expect(ghostPoseAt(decoded, 1)?.appearance).toEqual(appearance)
  expect(decodeCreatorGhostChallenge(legacy)?.appearance).toBeUndefined()
  expect(decodeCreatorGhostChallenge({ ...legacy, appearance: { ...appearance, paint: 'invalid' } })).toBeUndefined()
  expect(decodeCreatorGhostChallenge({ ...legacy, car: 'blue', appearance })).toBeUndefined()
})

it('credits a fresh Red personal ghost on an imported track against the frozen previous time', () => {
  const imported = { ...track, origin: 'imported' as const,
    creatorChallenge: { car: 'red' as const, laps: 1 as const, time: 18, frames } }
  const red = { ...setup, car: 'red' as const }
  const store = new BrowserGhostRepository(memory())
  let finishTime = 20
  const step: RaceStep = state => ({
    state: { ...state, phase: 'finished', elapsed: finishTime,
      vehicles: state.vehicles.map(vehicle => vehicle.player
        ? { ...vehicle, x: vehicle.x + 10, finishedAt: finishTime, speed: 100 } : vehicle) },
    events: [{ type: 'race-finished', reason: 'finished' }],
  })
  const session = new RaceSession({
    ghostStore: store, step,
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    random: { next: () => 0.5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
  })
  const input = { steering: 0, throttle: 1, braking: false }
  try {
    session.start(imported, red)
    session.advance(3.7, input)
    session.advance(1 / 60, input)
    expect(store.load(imported, red)?.time).toBe(20)
    finishTime = 19
    session.start(imported, { ...red, mode: 'ghost' })
    expect(session.snapshot()).toMatchObject({ ghostOrigin: 'personal', ghostTime: 20 })
    session.advance(3.7, input)
    session.advance(1 / 60, input)
    const completed = session.snapshot()
    expect(store.load(imported, red)?.time).toBe(19)
    expect(completed.result).toMatchObject({ playerTime: 19, ghostTime: 20 })
    expect(driverRaceFacts(completed)?.beatPersonalGhost).toBe(true)
    expect(questEventForRace(requireFixture(completed.result), 'red')).toMatchObject({ activities: expect.arrayContaining(['ghost']) })
  } finally { session.destroy() }
})
