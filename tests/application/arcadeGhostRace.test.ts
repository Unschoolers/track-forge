import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { RaceSession } from '@/application/race/raceSession'
import { garagePauseAvailable, retuneRaceSetup } from '@/application/race/raceSetup'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { ghostPoseAt, MAX_GHOST_FRAMES, type GhostFrame } from '@/application/race/ghostReplay'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
import { GhostRecording } from '@/application/race/ghostRecording'
import type { KeyValueStore } from '@/application/ports/storage'
import type { RaceStep } from '@/domain/race/raceEngine'

const track = createStarterTrack(asTrackId('arcade-ghost'), 1)
const setup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 1 }
const input = { steering: 0, throttle: 1, braking: false }
function memory(): KeyValueStore {
  const data = new Map<string, string>()
  return { get: (key) => data.get(key) ?? null,
    set: (key, value) => { data.set(key, value); return true },
    remove: (key) => data.delete(key) }
}
function session(store: BrowserGhostRepository, step?: RaceStep): RaceSession {
  return new RaceSession({ ghostStore: store,
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    random: { next: () => 0.5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
    ...(step ? { step } : {}),
  })
}
const frames: GhostFrame[] = [
  { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
  { t: 1, x: 100, y: 0, z: 0, angle: 0, structureRunId: null },
]
function finishAt(time: number, recover = false): RaceStep {
  return (state, _input, dt) => {
    const elapsed = state.elapsed + dt
    const finished = elapsed + 1e-8 >= time
    const player = state.vehicles.find((vehicle) => vehicle.player)
    if (!player) throw new Error('Missing player')
    const recovering = recover && state.elapsed === 0
    return {
      state: { ...state, elapsed, phase: finished ? 'finished' : 'running',
        vehicles: [{ ...player, x: player.x + (recovering ? 1000 : 1),
          speed: 60, finishedAt: finished ? elapsed : null }] },
      events: [
        ...(recovering ? [{ type: 'vehicle-recovered' as const,
          vehicleId: player.id, reason: 'water' as const,
          x: player.x, y: player.y, pathIndex: player.pathIndex }] : []),
        ...(finished ? [{ type: 'race-finished' as const, reason: 'finished' as const }] : []),
      ],
    }
  }
}

describe('Arcade ghost racing', () => {
  it('runs a shared creator replay as the target across player cars and requires matching laps', () => {
    const shared = { ...track, creatorChallenge: {
      car: 'red' as const, laps: 1 as const, time: 1, frames,
    } }
    const store = new BrowserGhostRepository(memory())
    store.record(shared, { ...setup, laps: 2 }, 1, frames)
    const race = session(store)
    const creator = { ...setup, ghostOpponent: 'creator' as const, mode: 'ghost' as const, car: 'green' as const }
    expect(race.ghostAvailability(shared, creator)).toEqual({ kind: 'exact', time: 1 })
    expect(race.ghostAvailability(shared, { ...creator, laps: 2 })).toEqual({
      kind: 'different-setup', setup: { car: 'red', laps: 1 },
    })
    expect(race.ghostTime(shared, setup)).toBeNull()
    expect(race.ghostSetups(shared)).toEqual([{ car: 'blue', laps: 2 }])
    expect(store.record(shared, creator, 2, frames.map(frame => ({ ...frame, t: frame.t * 2 })))).toBe(true)
    race.start(shared, creator)
    expect(race.snapshot()).toMatchObject({ ghostOrigin: 'creator', ghostTime: 1, personalGhostTime: 2 })
    expect(race.snapshot().ghost?.car).toBe('red')
    expect(race.snapshot().state?.vehicles.find((vehicle) => vehicle.player)?.car).toBe('green')
    race.restart()
    expect(race.snapshot()).toMatchObject({ ghostOrigin: 'creator', ghostTime: 1 })
    race.start(shared, { ...creator, laps: 2, car: 'blue' })
    expect(race.snapshot().setup?.mode).toBe('normal')
    expect(race.snapshot().personalGhostTime).toBeUndefined()
    expect(store.load(shared, { ...setup, laps: 2 })?.time).toBe(1)
  })

  it('exposes only the just-finished replay for the result share action', () => {
    const store = new BrowserGhostRepository(memory())
    store.record(track, setup, 5, frames)
    const race = session(store, finishAt(0.2))
    race.start(track, setup)
    expect(race.creatorGhostChallenge(track, setup, true)).toBeNull()
    race.advance(3.7, input)
    race.advance(0.25, input)
    const result = race.snapshot().result
    const challenge = race.creatorGhostChallenge(track, setup, true)
    expect(result?.outcome).toBe('finished')
    expect(challenge?.time).toBe(result?.playerTime)
    expect(challenge?.time).toBeLessThan(5)
  })

  it('records the real manual hold after the recovery cut without a scoring surcharge', () => {
    const race = session(new BrowserGhostRepository(memory()))
    race.start(track, setup)
    const source = race.snapshot().state?.vehicles[0]
    if (!source) throw new Error('Missing player')
    const before = { ...source, x: 1000 }
    const after = { ...before, x: 0, speed: 0 }
    const recorder = new GhostRecording(before)
    recorder.sample(before, 0.9)
    recorder.recover(before, after, 1)
    recorder.sample(after, 1.25)
    recorder.sample(after, 1.5)
    const recorded = recorder.finish(after, 2)
    expect(recorded?.at(-1)?.t).toBeCloseTo(2)
    const run = { car: 'blue' as const, time: 2, frames: recorded ?? [] }
    expect(ghostPoseAt(run, 0.99)?.x).toBe(1000)
    expect(ghostPoseAt(run, 1)?.x).toBe(0)
    expect(ghostPoseAt(run, 1.49)?.x).toBe(0)
  })
  it('preserves the original pre-cut pose when recovery repeats in the same tick', () => {
    const race = session(new BrowserGhostRepository(memory()))
    race.start(track, setup)
    const source = race.snapshot().state?.vehicles[0]
    if (!source) throw new Error('Missing player')
    const before = { ...source, x: 1000, y: 0 }
    const after = { ...before, x: 0 }
    const recorder = new GhostRecording(before)
    recorder.sample(before, 0.9)
    recorder.recover(before, after, 1)
    recorder.recover(after, after, 1)
    const saved = recorder.finish(after, 2)
    if (!saved) throw new Error('Missing recording')
    expect(ghostPoseAt({ car: 'blue', time: 2, frames: saved }, 0.95)?.x).toBe(1000)
    expect(ghostPoseAt({ car: 'blue', time: 2, frames: saved }, 1)?.x).toBe(0)
  })
  it('keeps the exact recovery timestamp when compacting a long recording', () => {
    const race = session(new BrowserGhostRepository(memory()))
    race.start(track, setup)
    const source = race.snapshot().state?.vehicles[0]
    if (!source) throw new Error('Missing player')
    const before = { ...source, x: 0, y: 0 }
    const after = { ...before, x: 1000 }
    const recorder = new GhostRecording(before)
    recorder.sample(before, 0.2)
    recorder.recover(before, after, 1)
    for (let index = 1; index <= 3300; index++) recorder.sample(after, 1 + index * 0.2)
    const saved = recorder.finish(after, 662)
    if (!saved) throw new Error('Missing recording')
    expect(saved.length).toBeLessThanOrEqual(MAX_GHOST_FRAMES)
    expect(ghostPoseAt({ car: 'blue', time: 662, frames: saved }, 1)?.x).toBe(1000)
    expect(saved.some((frame) => frame.cut && frame.t === 1)).toBe(true)
  })
  it('reports failure to replace an existing best while retaining the old replay', () => {
    const data = memory()
    let fail = false
    const store = new BrowserGhostRepository({ ...data, set: (key, value) => !fail && data.set(key, value) })
    store.record(track, setup, 1, frames)
    fail = true
    const race = session(store, finishAt(0.2))
    race.start(track, setup)
    race.advance(3.7, input)
    race.advance(0.25, input)
    expect(race.snapshot().result?.ghostSaveFailed).toBe(true)
    expect(store.load(track, setup)?.time).toBe(1)
  })
  it('makes a completed Arcade race including water recovery available as a creator challenge', () => {
    const store = new BrowserGhostRepository(memory())
    const race = session(store, finishAt(0.2, true))
    race.start(track, setup)
    race.advance(3.7, input)
    race.advance(0.25, input)
    expect(race.snapshot().result?.outcome).toBe('finished')
    const saved = store.load(track, setup)
    expect(saved).not.toBeNull()
    expect(saved?.frames.some((frame) => frame.cut)).toBe(true)
    const challenge = race.creatorGhostChallenge(track, setup)
    expect(challenge?.time).toBe(saved?.time)
    expect(challenge?.frames.some((frame) => frame.cut)).toBe(true)
    expect(race.creatorGhostChallenge(track, setup, true)?.frames.some((frame) => frame.cut)).toBe(true)
  })
  it('saves manual recoveries without interpolating across their teleport', () => {
    const store = new BrowserGhostRepository(memory())
    const race = session(store, finishAt(0.3))
    race.start(track, setup)
    race.advance(3.7, input)
    race.advance(0.1, input)
    race.resetPlayer()
    race.advance(0.25, input)
    expect(store.load(track, setup)?.frames.some((frame) => frame.cut)).toBe(true)
    expect(race.creatorGhostChallenge(track, setup)?.frames.some((frame) => frame.cut)).toBe(true)
  })
  it('holds the pre-recovery position until the exact recovery timestamp', () => {
    const run = { car: 'blue' as const, time: 1,
      frames: [requireFixture(frames[0]), { ...requireFixture(frames[1]), cut: true }] }
    expect(ghostPoseAt(run, 0.5)?.x).toBe(0)
    expect(ghostPoseAt(run, 1)?.x).toBe(100)
  })
  it('shows a ghost only for explicitly selected solo Ghost Race', () => {
    const store = new BrowserGhostRepository(memory())
    store.record(track, setup, 1, frames)
    const race = session(store)
    race.start(track, setup)
    expect(race.snapshot().ghost).toBeNull()
    expect(race.snapshot().state?.vehicles).toHaveLength(4)
    race.start(track, { ...setup, mode: 'ghost' })
    expect(race.snapshot().ghost?.car).toBe('blue')
    expect(race.snapshot().ghostTime).toBe(1)
    expect(race.snapshot().state?.vehicles).toHaveLength(1)
    expect(race.ghostTime(track, setup)).toBe(1)
    race.start(track, { ...setup, car: 'red', mode: 'ghost' })
    expect(race.snapshot().setup?.mode).toBe('normal')
    expect(race.snapshot().state?.vehicles).toHaveLength(4)
  })
  it('keeps long Arcade races recordable within the sample budget', () => {
    const store = new BrowserGhostRepository(memory())
    const race = session(store, finishAt(360))
    race.start(track, setup)
    race.advance(3.7, input)
    for (let frame = 0; frame < 360 * 60; frame++) race.advance(1 / 60, input)
    const saved = store.load(track, setup)
    expect(saved).not.toBeNull()
    expect(saved?.frames.length).toBeLessThanOrEqual(MAX_GHOST_FRAMES)
    expect(saved?.frames[0]?.t).toBe(0)
    expect(saved?.frames.at(-1)?.t).toBeCloseTo(360)
  })
  it('records five-minute runs within the replay budget', () => {
    const store = new BrowserGhostRepository(memory())
    const race = session(store, finishAt(300))
    const manual = setup
    race.start(track, manual)
    race.advance(3.7, input)
    for (let frame = 0; frame < 300 * 60 + 1; frame++) race.advance(1 / 60, input)
    const saved = store.load(track, manual)
    expect(saved).not.toBeNull()
    expect(requireFixture(saved).frames.length).toBeLessThanOrEqual(MAX_GHOST_FRAMES)
    expect(requireFixture(saved).frames.at(-1)?.t).toBeCloseTo(300)
  })
  it('uses separate open-route ghosts and falls back to solo Time Trial', () => {
    const store = new BrowserGhostRepository(memory())
    const open = { ...track, routeKind: 'point-to-point' as const }
    expect(store.record(track, setup, 1, frames)).toBe(true)
    expect(store.load(open, setup)).toBeNull()
    const race = session(store, finishAt(0.2))
    race.start(open, { ...setup, laps: 3, mode: 'ghost' })
    expect(race.snapshot().setup).toMatchObject({ laps: 1, mode: 'time-trial' })
    expect(race.snapshot().state?.vehicles).toHaveLength(1)
    race.advance(3.7, input)
    race.advance(0.25, input)
    expect(store.load(open, setup)).not.toBeNull()
    race.start(open, { ...setup, mode: 'ghost' })
    expect(race.snapshot().setup?.mode).toBe('ghost')
  })
  it('keeps the original Ghost Race target after saving a faster finish', () => {
    const store = new BrowserGhostRepository(memory())
    store.record(track, setup, 1, frames)
    const race = session(store, finishAt(0.2))
    race.start(track, { ...setup, mode: 'ghost' })
    race.advance(3.7, input)
    race.advance(0.25, input)
    expect(race.snapshot().result?.ghostTime).toBe(1)
    expect(race.snapshot().ghostTime).toBe(1)
    expect(race.snapshot().result?.ghostSaved).toBe(true)
    expect(store.load(track, setup)?.time).toBeCloseTo(0.2)
  })
  it('evicts older combinations before failing to save a new best when storage is full', () => {
    const data = memory()
    let quota = Infinity
    const store = new BrowserGhostRepository({ ...data,
      set: (key, value) => value.length <= quota && data.set(key, value) })
    expect(store.record(track, setup, 1, frames)).toBe(true)
    quota = (data.get('trackforge-ghost-runs-v2')?.length ?? 0) + 20
    const other = { ...track, id: asTrackId('another-ghost') }
    expect(store.record(other, setup, 1, frames)).toBe(true)
    expect(store.load(other, setup)?.time).toBe(1)
    expect(store.load(track, setup)).toBeNull()
  })
})

it('reapplies the signed friend setup at session start and restart', () => {
  const shared = { ...track, inboxChallengeOrigin: { id: 'message', owner: 'friend' },
    creatorChallenge: { car: 'red' as const, laps: 1 as const, time: 1, frames,
      conditions: { difficulty: 'hard' as const, lighting: 'night' as const, weather: 'snowstorm' as const } } }
  const race = session(new BrowserGhostRepository(memory()))
  race.start(shared, { ...setup, car: 'green', laps: 2, mode: 'ghost', lighting: 'day', weather: 'clear' })
  const expected = { car: 'red', laps: 1, mode: 'ghost', difficulty: 'hard', lighting: 'night', weather: 'snowstorm' }
  expect(race.snapshot().setup).toEqual(expected)
  expect(race.snapshot().state?.vehicles.find(vehicle => vehicle.player)?.car).toBe('red')
  expect(race.snapshot().ghostTime).toBe(1)
  race.restart()
  expect(race.snapshot().setup).toEqual(expected)
  const before = race.snapshot()
  race.setPaused(true)
  expect(garagePauseAvailable(race.snapshot())).toBe(true)
  const builds = { ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 6, braking: 4 } }
  const tuned = retuneRaceSetup(requireFixture(before.setup), {
    car: 'green', difficulty: 'easy', raceLaps: 3, raceMode: 'normal',
    audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true, playerBuilds: builds,
  })
  race.start(requireFixture(before.track), tuned)
  expect(race.snapshot().setup).toEqual({ ...expected, playerTuning: tuned.playerTuning })
  expect(race.snapshot().setup?.playerTuning?.allocation).toEqual(builds.red)
  expect(race.snapshot().track?.inboxChallengeOrigin).toEqual(shared.inboxChallengeOrigin)
  expect(race.snapshot().track?.creatorChallenge).toEqual(shared.creatorChallenge)
  expect(race.snapshot().ghostTime).toBe(1)
  expect(race.snapshot().ghost?.car).toBe('red')
  expect(race.snapshot().runId).not.toBe(before.runId)
  expect(race.snapshot().result).toBeNull()
})
it('stores the recorded weather and lighting rather than the later sharing preferences', () => {
  const store = new BrowserGhostRepository(memory())
  const race = session(store, finishAt(0.2))
  const original = { ...setup, lighting: 'night' as const, weather: 'snowstorm' as const, difficulty: 'hard' as const }
  race.start(track, original)
  race.advance(3.7, input)
  race.advance(0.25, input)
  const conditions = { lighting: 'night', weather: 'snowstorm', difficulty: 'hard' }
  expect(store.load(track, setup)?.conditions).toEqual(conditions)
  expect(race.creatorGhostChallenge(track, setup)?.conditions).toEqual(conditions)
  expect(race.creatorGhostChallenge(track, setup, true)?.conditions).toEqual(conditions)
})
