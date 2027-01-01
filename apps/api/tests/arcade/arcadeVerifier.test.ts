import { describe, expect, it, vi } from 'vitest'
import { prepareArcadeAttempt } from '@/application/playground/arcadeRun'
import { RaceSession } from '@/application/race/raceSession'
import type { Vector2 } from '@/domain/model'
import { decodeArcadeLevel } from '@/domain/playground/arcadeWire'
import { starterLevel } from '@/domain/playground/levels'
import { COIN_RADIUS, type PlaygroundLevel, type PlaygroundRules } from '@/domain/playground/model'
import type { Preferences } from '@/application/ports/storage'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { PLAYER_TUNING_REVISION } from '@/domain/race/playerTuning'
import { LEGACY_ZONE_CELLS } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateArcadeLevel, verifyArcadeProof, verifyArcadeRun } from '../../validation/arcade-verifier'

const straight = starterLevel('coin-rush', 'grass').track
const timeBomb: PlaygroundLevel = { track: straight, rules: { kind: 'time-bomb', seconds: 20, bonus: 5 } }
const jump = starterLevel('precision-jump', 'grass')
const fullThrottle = { steering: 0, throttle: 1, braking: false }
const blueDriver: Pick<Preferences, 'car' | 'playerBuilds'> = { car: 'blue' }

function encoded(level: PlaygroundLevel) {
  return { track: encodeStoredCourse(level.track), rules: level.rules }
}

function staged(level: PlaygroundLevel) {
  const result = validateArcadeLevel(encoded(level))
  if (!result) throw new Error('Expected a valid Arcade course.')
  const card = { kind: result.kind, name: 'Arcade Test', revision: 'test-revision' }
  return { model: decodeArcadeLevel({ ...card, level: result.level }, card), stored: result.level }
}

function start(level: PlaygroundLevel, driver = blueDriver) {
  const geometry = new TrackGeometryService()
  const prepared = prepareArcadeAttempt(level, geometry, driver)
  if ('error' in prepared) throw new Error(prepared.error)
  const session = new RaceSession({ geometry, random: { next: () => 0.8 },
    scoreStore: { record: vi.fn(), forTrack: () => [], removeTrack: vi.fn() },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() } })
  session.start(prepared.track, prepared.setup)
  return { session, prepared }
}

function finish(session: RaceSession) {
  for (let frame = 0; frame < 1000 && !session.snapshot().result; frame++) session.advance(0.125, fullThrottle)
  const result = session.snapshot().result
  if (!result) throw new Error('Arcade attempt did not finish.')
  return result
}

function drive(level: PlaygroundLevel, driver = blueDriver) {
  const { model, stored } = staged(level)
  const { session, prepared } = start(model, driver)
  try {
    const result = finish(session)
    return { proof: prepared.proof(), progress: prepared.setup.playground.read(), result, stored }
  } finally { session.destroy() }
}

describe('Arcade replay verification', () => {
  it('derives Time Bomb time from the verified gate finish and rejects tampered tapes', () => {
    const { stored, proof, result } = drive(timeBomb)
    expect(proof).toMatchObject({ version: 2, build: { car: 'blue' } })
    const time = result.playerTime
    if (time === null) throw new Error('Expected the player to finish.')
    expect(verifyArcadeProof(stored, proof)).toEqual({ timeMs: Math.round(time * 1000), count: 0, distance: 0, car: 'blue' })
    const ticks = Math.ceil(time / RACE_TICK_SECONDS)
    const controlRow = (count: number) => [count, 0, 1, 0, 0]
    const invalid = [[controlRow(ticks - 1)], [controlRow(ticks + 1)], [[ticks, 0, 2, 0, 0]],
      [[1, 0, 1, 0, 1], controlRow(ticks - 1)], [controlRow(MAX_REPLAY_TICKS + 1)]]
    for (const version of [1, 2]) {
      const envelope = version === 1 ? { version } : { version, build: blueDriver }
      for (const controls of invalid) expect(verifyArcadeProof(stored, { ...envelope, controls })).toBeNull()
      expect(verifyArcadeProof(stored, { ...envelope, controls: [controlRow(ticks)], timeMs: 1 })).toBeNull()
    }
    expect(verifyArcadeProof(stored, { version: 3, controls: [controlRow(ticks)] })).toBeNull()
  })

  it('checks the Time Bomb medal against the remaining fuse after a checkpoint grant', () => {
    const { proof, result } = drive(timeBomb)
    if (result.playerTime === null) throw new Error('Expected a verified finish.')
    const seconds = Math.ceil(result.playerTime) - 1
    for (const grant of [1, 2]) {
      const { stored } = staged({ track: straight, rules: { kind: 'time-bomb', seconds, bonus: 5, gateSeconds: [grant] } })
      expect(verifyArcadeRun(stored, proof)?.evidence).toEqual({ kind: 'time-bomb', medal: grant === 2 })
    }
  })

  it.each([6, 7])('checks the full published coin count with %i of 10 pickups', picked => {
    const coins = Array.from({ length: 10 }, (_, index) => ({ x: 140 + index * 80, y: index < picked ? 150 : 1_000 }))
    const { stored, proof } = drive({ track: straight, rules: { kind: 'coin-rush', coins } })
    expect(verifyArcadeRun(stored, proof)).toMatchObject({
      score: { count: picked }, evidence: { kind: 'coin-rush', medal: picked === 7 },
    })
  })

  it('scores a partial finish by the last pickup and requires the exact v3 and v4 finish tick', () => {
    const coin = { x: 140, y: 150 }
    const level = { track: straight, rules: { kind: 'coin-rush', coins: [coin, { x: 0, y: 10_000 }] } } satisfies PlaygroundLevel
    const { stored, proof, progress, result } = drive(level)
    const ticks = Math.round((result.playerTime ?? 0) / RACE_TICK_SECONDS)
    const tape = (length: number, version = 4) => ({ version, build: blueDriver, controls: [[length, 0, 1, 0, 0]] })
    expect(proof).toEqual(tape(ticks))
    expect(progress).toMatchObject({ outcome: 'complete', count: 1 })
    expect(progress.remaining).toBeGreaterThan(0)
    const completion = drive({ track: straight, rules: { kind: 'coin-rush', coins: [coin] } })
    expect(completion.progress.outcome).toBe('complete')
    const timeMs = Math.round((completion.result.playerTime ?? 0) * 1000)
    expect(timeMs).toBeGreaterThan(0)
    expect(timeMs).toBeLessThan(ticks * RACE_TICK_SECONDS * 1000)
    const score = { count: 1, timeMs, distance: 0, car: 'blue' }
    expect(verifyArcadeProof(completion.stored, completion.proof)).toEqual(score)
    expect(verifyArcadeProof(stored, proof)).toEqual(score)
    for (const version of [3, 4]) {
      expect(verifyArcadeProof(stored, tape(ticks, version))).toEqual(score)
      expect(verifyArcadeProof(stored, tape(ticks - 1, version))).toBeNull()
      expect(verifyArcadeProof(stored, tape(ticks + 1, version))).toBeNull()
    }

    // Older clients could drive past the stripe until their 60-second clock expired.
    const controls = [[3600, 0, 1, 0, 0]]
    expect(verifyArcadeProof(stored, { version: 1, controls })).toEqual(score)
    expect(verifyArcadeProof(stored, { version: 2, build: blueDriver, controls })).toEqual(score)
    expect(verifyArcadeProof(stored, tape(ticks, 2))).toBeNull()
    expect(verifyArcadeProof(stored, tape(ticks, 5))).toBeNull()
  })

  it.each([timeBomb, jump])('rejects v3 and v4 envelopes for an otherwise valid $rules.kind run', level => {
    const { stored, proof } = drive(level)
    if (!proof || typeof proof !== 'object') throw new Error('Expected a captured control tape.')
    expect(verifyArcadeProof(stored, proof)).not.toBeNull()
    expect(verifyArcadeProof(stored, { ...proof, version: 3 })).toBeNull()
    expect(verifyArcadeProof(stored, { ...proof, version: 4 })).toBeNull()
  })

  it.each([
    { name: 'temporary spawn strip', track: { ...straight, points: [], recoveryCheckpoints: [] } },
    { name: 'legacy circuit', track: createStarterTrack(straight.id, 1) },
  ])('uses v4 without a stripe on a $name, still accepts v2, and rejects v3', ({ track }) => {
    const first = track.points[0] ?? { x: 0, y: 0 }
    const coins = [{ x: first.x, y: first.y, scale: 1.5 }, { x: 0, y: 10_000 }]
    const { stored, progress, proof } = drive({ track, rules: { kind: 'coin-rush', seconds: 7, coins } })
    expect(progress).toMatchObject({ outcome: 'complete', remaining: 0, count: 1 })
    expect(proof).toMatchObject({ version: 4 })
    if (!proof || typeof proof !== 'object') throw new Error('Expected a captured control tape.')
    expect(verifyArcadeProof(stored, proof)).toMatchObject({ count: 1 })
    expect(verifyArcadeProof(stored, { ...proof, version: 2 })).toMatchObject({ count: 1 })
    expect(verifyArcadeProof(stored, { ...proof, version: 3 })).toBeNull()
  })

  it('rejects a Coin Rush timeout with zero pickups', () => {
    const { stored, proof, progress } = drive({ track: straight, rules: { kind: 'coin-rush', coins: [{ x: 0, y: 10_000 }] } })
    expect(progress).toMatchObject({ outcome: 'timeout', count: 0 })
    expect(proof).toBeUndefined()
    for (const version of [2, 3, 4]) {
      expect(verifyArcadeProof(stored, { version, build: blueDriver, controls: [[3600, 0, 1, 0, 0]] })).toBeNull()
    }
  })

  it('preserves validated objective scale and rejects malformed or unplaced server rules', () => {
    const scaled = { track: straight, rules: { kind: 'coin-rush', coins: [{ x: 140, y: 150, scale: 1.5 }] } } satisfies PlaygroundLevel
    const scaledStored = staged(scaled).stored
    expect(scaledStored.rules).toEqual({ kind: 'coin-rush', coins: [{ x: 140, y: 150, scale: 1.5 }] })
    for (const scale of [0, 0.49, 1.51, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(validateArcadeLevel(encoded({ ...scaled, rules: { ...scaled.rules, coins: [{ x: 140, y: 150, scale }] } }))).toBeNull()
    }
    const unplaced = { track: encodeStoredCourse(jump.track), rules: { kind: 'precision-jump', target: { x: 1290, y: -24 }, unplaced: true } }
    expect(validateArcadeLevel(unplaced)).toBeNull()
    expect(verifyArcadeProof(unplaced, { version: 2, build: blueDriver, controls: [[1, 0, 0, 0, 0]] })).toBeNull()
  })

  it('derives Precision Jump distance and time from the real landing and rejects a miss', () => {
    const { stored, proof, result, progress } = drive(jump)
    expect(proof).toMatchObject({ version: 2, build: { car: 'blue' } })
    expect(progress.outcome).toBe('complete')
    expect(verifyArcadeProof(stored, proof)).toEqual({ distance: progress.distance, count: 0, timeMs: Math.round((result.playerTime ?? 0) * 1000), car: 'blue' })
    expect(verifyArcadeRun(stored, proof)?.evidence).toEqual({ kind: 'precision-jump', medal: true })
    const miss: PlaygroundRules = { kind: 'precision-jump', target: { x: -1_000, y: 0 } }
    const changed = { ...jump, rules: miss }
    expect(verifyArcadeProof(staged(changed).stored, proof)).toBeNull()
    expect(drive(changed).proof).toBeUndefined()
  })

  it('resets on restart and records exact continuous controls only during driving ticks', () => {
    const { model, stored } = staged(timeBomb)
    const { session, prepared } = start(model)
    try {
      session.advance(0.5, fullThrottle)
      expect(prepared.proof()).toBeUndefined()
      finish(session)
      expect(verifyArcadeProof(stored, prepared.proof())).toMatchObject({ car: 'blue' })
      session.restart()
      expect(prepared.proof()).toBeUndefined()
      expect(session.snapshot().state?.countdown).toBe(1)
      for (let frame = 0; frame < 8; frame++) session.advance(0.125, fullThrottle)
      const input = { steering: Number.EPSILON, throttle: 0.12345678901234568, braking: true }
      session.setPaused(true)
      session.advance(0.125, fullThrottle)
      session.setPaused(false)
      session.advance(RACE_TICK_SECONDS, input)
      session.advance(RACE_TICK_SECONDS, input)
      finish(session)
      const proof = prepared.proof()
      expect(proof).toMatchObject({ version: 2, build: { car: 'blue' }, controls: [[2, input.steering, input.throttle, 1, 0], expect.any(Array)] })
      expect(verifyArcadeProof(stored, proof)).toMatchObject({ car: 'blue' })
    } finally { session.destroy() }
  })

  it('verifies Brake-held reverse from rest in Coin Rush and rejects it as a legacy tape', () => {
    const level = { track: straight, rules: { kind: 'coin-rush', coins: [{ x: -140, y: 150 }] } } satisfies PlaygroundLevel
    const { model, stored } = staged(level)
    const { session, prepared } = start(model)
    try {
      const spawnX = session.snapshot().state?.vehicles[0]?.x
      if (spawnX === undefined) throw new Error('Expected a player at the spawn.')
      for (let frame = 0; frame < 600 && !session.snapshot().result; frame++) {
        session.advance(RACE_TICK_SECONDS, { steering: 0, throttle: 0, braking: true })
      }
      const proof = prepared.proof()
      if (!proof || typeof proof !== 'object' || !('controls' in proof)) throw new Error('Expected a captured control tape.')
      expect(session.snapshot().state?.vehicles[0]?.x).toBeLessThan(spawnX)
      expect(proof).toMatchObject({ version: 4, build: { car: 'blue' } })
      expect(verifyArcadeProof(stored, proof)).toEqual({ count: 1, distance: 0, timeMs: expect.any(Number), car: 'blue' })
      expect(verifyArcadeProof(stored, { version: 2, build: blueDriver, controls: proof.controls }))
        .toEqual({ count: 1, distance: 0, timeMs: expect.any(Number), car: 'blue' })
      expect(verifyArcadeProof(stored, { version: 1, controls: proof.controls })).toBeNull()
    } finally { session.destroy() }
  })

  it('keeps authentic v1 stationary braking and forward collection timing verifiable', () => {
    const coin = { x: 140, y: 150 }
    const level = { track: straight, rules: { kind: 'coin-rush', coins: [coin] } } satisfies PlaygroundLevel
    const { stored } = staged(level)
    // Confirmed against the shipped v1 worker. Brake pressure needs time to release.
    const controls = [[120, 0, 0, 1, 0], [72, 0, 1, 0, 0]]
    expect(verifyArcadeProof(stored, { version: 1, controls })).toEqual({ count: 1, distance: 0, timeMs: 3200, car: 'blue' })
    expect(verifyArcadeProof(stored, { version: 2, build: blueDriver, controls })).toBeNull()
  })

  it('uses the published Coin Rush duration and rejects old clients on custom clocks', () => {
    const rules = { kind: 'coin-rush', seconds: 3, coins: [{ x: 140, y: 150 }, { x: 0, y: 1000 }] } as const
    const { proof, stored, progress } = drive({ track: straight, rules })
    expect(progress).toMatchObject({ count: 1, outcome: 'complete', remaining: 0 })
    const controls = [[180, 0, 1, 0, 0]]
    expect(proof).toEqual({ version: 4, build: { car: 'blue' }, controls })
    expect(verifyArcadeProof(stored, proof)).toMatchObject({ count: 1, car: 'blue' })
    expect(verifyArcadeProof(stored, { version: 1, controls })).toBeNull()
    expect(verifyArcadeProof(stored, { version: 2, build: blueDriver, controls: [[181, 0, 1, 0, 0]] })).toBeNull()
  })

  it('verifies pickups before the clock on the final v4 tick and excludes exact and late contacts', () => {
    const seconds = 1
    const ticks = Math.round(seconds / RACE_TICK_SECONDS)
    const levelForCoin = (coin: Vector2): PlaygroundLevel => ({
      track: straight, rules: { kind: 'coin-rush', seconds, coins: [coin] },
    })
    const { session } = start(staged(levelForCoin({ x: 10_000, y: 150 })).model)
    let finalTick: { before: Vector2; after: Vector2 }
    try {
      for (let frame = 0; frame < ticks * 3 && session.snapshot().state?.tick !== ticks - 1; frame++) {
        session.advance(RACE_TICK_SECONDS, fullThrottle)
      }
      const state = session.snapshot().state
      const before = state?.vehicles[0]
      if (state?.tick !== ticks - 1 || !before) throw new Error('Expected the penultimate tick.')
      expect(state.elapsed).toBeCloseTo(seconds - RACE_TICK_SECONDS, 8)
      session.advance(RACE_TICK_SECONDS, fullThrottle)
      const after = session.snapshot().state?.vehicles[0]
      if (!after || after.x <= before.x) throw new Error('Expected final-tick movement.')
      finalTick = { before, after }
    } finally { session.destroy() }

    const { before, after } = finalTick
    const dx = after.x - before.x
    const dy = after.y - before.y
    const travel = Math.hypot(dx, dy)
    const coinAt = (contact: number): Vector2 => {
      const fraction = (contact + COIN_RADIUS) / travel
      return { x: before.x + fraction * dx, y: before.y + fraction * dy }
    }
    const early = drive(levelForCoin(coinAt(travel / 2)))
    const controls = [[ticks, 0, 1, 0, 0]]
    expect(early.progress).toMatchObject({ count: 1, outcome: 'complete' })
    expect(early.proof).toEqual({ version: 4, build: blueDriver, controls })
    expect(verifyArcadeProof(early.stored, early.proof)).toMatchObject({ count: 1, timeMs: 1000 })
    for (const version of [2, 3]) {
      expect(verifyArcadeProof(early.stored, { version, build: blueDriver, controls })).toBeNull()
    }
    for (const offset of [0, 1]) {
      const late = drive(levelForCoin(coinAt(travel + offset)))
      expect(late.progress).toMatchObject({ count: 0, outcome: 'timeout' })
      expect(late.proof).toBeUndefined()
      expect(verifyArcadeProof(late.stored, early.proof)).toBeNull()
    }
  })

  it('replays a tuned Red build on a custom Time Bomb clock and rejects invalid build and clock data', () => {
    const allocation = { speed: 7, acceleration: 6, handling: 4, braking: 4, offroad: 4 }
    const driver = { car: 'red', playerBuilds: { ...DEFAULT_PLAYER_BUILDS, red: allocation } } as const
    const level = { track: straight, rules: { kind: 'time-bomb', seconds: 5, bonus: 5, gateSeconds: [7] } } satisfies PlaygroundLevel
    const { proof, stored } = drive(level, driver)
    const build = { car: 'red', playerTuning: { revision: PLAYER_TUNING_REVISION, allocation } }
    expect(proof).toMatchObject({ version: 2, build })
    expect(verifyArcadeProof(stored, proof)).toMatchObject({ ...build, count: 0, distance: 0 })

    if (!proof || typeof proof !== 'object' || !('controls' in proof)) throw new Error('Expected a captured control tape.')
    for (const invalidBuild of [
      { ...build, car: 'purple' },
      { ...build, playerTuning: { revision: 'unknown', allocation } },
      { ...build, playerTuning: { revision: PLAYER_TUNING_REVISION,
        allocation: { speed: 10, acceleration: 10, handling: 5, braking: 1, offroad: 1 } } },
      { ...build, physicsVersion: 1 },
    ]) {
      expect(verifyArcadeProof(stored, { ...proof, build: invalidBuild })).toBeNull()
    }
    expect(validateArcadeLevel(encoded({ ...level, rules: { ...level.rules, gateSeconds: [0] } }))).toBeNull()
    expect(validateArcadeLevel(encoded({ ...level, rules: { ...level.rules, gateSeconds: [7, 7] } }))).toBeNull()
    expect(verifyArcadeProof(stored, { version: 1, controls: proof.controls })).toBeNull()
  })

  it('checks the Precision Jump clock before accepting a landing', () => {
    const { proof } = drive(jump)
    const early = staged({ ...jump, rules: { ...jump.rules, seconds: 1 } })
    expect(early.model.rules.seconds).toBe(1)
    expect(verifyArcadeProof(early.stored, proof)).toBeNull()
    expect(validateArcadeLevel(encoded({ ...jump, rules: { ...jump.rules, seconds: 301 } }))).toBeNull()
  })

  it('strips private metadata and preserves the authored appearance when staging', () => {
    const packed = encoded({ ...timeBomb, track: { ...straight, creator: { id: 'private-author', name: 'Private' },
      origin: 'imported', signedSource: 'private-source', raceRevision: 42, environmentId: 'desert' } })
    const result = validateArcadeLevel({ track: { ...packed.track, unknownMetadata: 'private-extra' },
      rules: { ...packed.rules, unknownMetadata: 'private-rule' } })
    expect(result).toMatchObject({ kind: 'time-bomb', level: { track: { id: 'arcade-time-bomb', environmentId: 'desert' },
      rules: { kind: 'time-bomb', bonus: 5, seconds: 20 } } })
    expect(JSON.stringify(result)).not.toContain('private-')
  })

  it('preserves packed scenery zones above the legacy cell limit', () => {
    const sceneryZones = Array.from({ length: LEGACY_ZONE_CELLS + 1 }, (_, x) => ({
      x, y: 5, kind: 'desert-oasis' as const, density: 35, seed: 1,
    }))
    const track = { ...straight, environmentId: 'desert' as const, desertAppearance: { sceneryZones } }
    const { model } = staged({ ...timeBomb, track })
    expect(model.track.desertAppearance?.sceneryZones).toEqual(sceneryZones)
  })

  it('rejects courses with a Time Bomb fuse that can exceed the replay tick budget', () => {
    const recoveryCheckpoints = Array.from({ length: 9 }, (_, index) => (index + 1) / 10)
    const level: PlaygroundLevel = { track: { ...straight, recoveryCheckpoints }, rules: { kind: 'time-bomb', seconds: 120, bonus: 30 } }
    expect(validateArcadeLevel(encoded(level))).toBeNull()
    expect(validateArcadeLevel(encoded({ ...level, rules: { ...level.rules, bonus: 20 } }))).not.toBeNull()
  })
})
