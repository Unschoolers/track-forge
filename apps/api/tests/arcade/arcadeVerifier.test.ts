import { describe, expect, it, vi } from 'vitest'
import { prepareArcadeAttempt } from '@/application/playground/arcadeRun'
import { RaceSession } from '@/application/race/raceSession'
import { decodeArcadeLevel } from '@/domain/playground/arcadeWire'
import { starterLevel } from '@/domain/playground/levels'
import type { PlaygroundLevel, PlaygroundRules } from '@/domain/playground/model'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { LEGACY_ZONE_CELLS } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateArcadeLevel, verifyArcadeProof } from '../../validation/arcade-verifier'

const straight = starterLevel('coin-rush', 'grass').track
const timeBomb: PlaygroundLevel = { track: straight, rules: { kind: 'time-bomb', seconds: 20, bonus: 5 } }
const jump = starterLevel('precision-jump', 'grass')
const fullThrottle = { steering: 0, throttle: 1, braking: false }

function encoded(level: PlaygroundLevel) {
  return { track: encodeStoredCourse(level.track), rules: level.rules }
}

function staged(level: PlaygroundLevel) {
  const result = validateArcadeLevel(encoded(level))
  if (!result) throw new Error('Expected a valid Arcade course.')
  const card = { kind: result.kind, name: 'Arcade Test', revision: 'test-revision' }
  return { model: decodeArcadeLevel({ ...card, level: result.level }, card), stored: result.level }
}

function start(level: PlaygroundLevel) {
  const geometry = new TrackGeometryService()
  const prepared = prepareArcadeAttempt(level, geometry)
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

function drive(level: PlaygroundLevel) {
  const { model, stored } = staged(level)
  const { session, prepared } = start(model)
  try {
    const result = finish(session)
    return { proof: prepared.proof(), progress: prepared.setup.playground.read(), result, stored }
  } finally { session.destroy() }
}

describe('Arcade replay verification', () => {
  it('derives Time Bomb time from the verified gate finish and rejects tampered tapes', () => {
    const { stored, proof, result } = drive(timeBomb)
    const time = result.playerTime
    if (time === null) throw new Error('Expected the player to finish.')
    expect(verifyArcadeProof(stored, proof)).toEqual({ timeMs: Math.round(time * 1000), count: 0, distance: 0 })
    const ticks = Math.ceil(time / RACE_TICK_SECONDS)
    const controlRow = (count: number) => [count, 0, 1, 0, 0]
    for (const controls of [[controlRow(ticks - 1)], [controlRow(ticks + 1)], [[ticks, 0, 2, 0, 0]],
      [[1, 0, 1, 0, 1], controlRow(ticks - 1)], [controlRow(MAX_REPLAY_TICKS + 1)]]) {
      expect(verifyArcadeProof(stored, { version: 1, controls })).toBeNull()
    }
    expect(verifyArcadeProof(stored, { version: 1, controls: [controlRow(ticks)], timeMs: 1 })).toBeNull()
  })

  it.each(['complete', 'timeout'] as const)('scores a Coin Rush %s using the last distinct pickup tick', outcome => {
    const coin = { x: 140, y: 150 }
    const coins = outcome === 'complete' ? [coin] : [coin, { x: 150, y: 10_000 }]
    const { stored, proof, progress } = drive({ track: straight, rules: { kind: 'coin-rush', coins } })
    expect(progress.outcome).toBe(outcome)
    const score = verifyArcadeProof(stored, proof)
    const completion = drive({ track: straight, rules: { kind: 'coin-rush', coins: [coin] } })
    expect(score).toEqual({ count: 1, timeMs: Math.round((completion.result.playerTime ?? 0) * 1000), distance: 0 })
    expect(score?.timeMs).toBeGreaterThan(0)
    expect(score?.timeMs).toBeLessThan(60_000)
  })

  it('rejects a Coin Rush timeout with zero pickups', () => {
    const { stored, proof, progress } = drive({ track: straight, rules: { kind: 'coin-rush', coins: [{ x: 0, y: 10_000 }] } })
    expect(progress).toMatchObject({ outcome: 'timeout', count: 0 })
    expect(proof).toBeUndefined()
    expect(verifyArcadeProof(stored, { version: 1, controls: [[3600, 0, 1, 0, 0]] })).toBeNull()
  })

  it('derives Precision Jump distance and time from the real landing and rejects a miss', () => {
    const { stored, proof, result, progress } = drive(jump)
    expect(progress.outcome).toBe('complete')
    expect(verifyArcadeProof(stored, proof)).toEqual({ distance: progress.distance, count: 0, timeMs: Math.round((result.playerTime ?? 0) * 1000) })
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
      expect(verifyArcadeProof(stored, prepared.proof())).not.toBeNull()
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
      expect(proof).toMatchObject({ controls: [[2, input.steering, input.throttle, 1, 0], expect.any(Array)] })
      expect(verifyArcadeProof(stored, proof)).not.toBeNull()
    } finally { session.destroy() }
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
