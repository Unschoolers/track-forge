import { expect, it } from 'vitest'
import { ghostPlaybackSplits } from '@/application/race/ghostPlaybackSplits'
import type { GhostRun } from '@/application/race/ghostReplay'
import { RaceSession } from '@/application/race/raceSession'
import { simulateReplay } from '../../apps/api/validation/race-verifier'
import { asTrackId } from '@/domain/model'
import { GHOST_ORIGINS, type GhostOrigin } from '@/domain/race/ghostRaceConditions'
import { createRace } from '@/domain/race/raceFactory'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'

const stage = {
  ...createStarterTrack(asTrackId('ghost-playback-stage'), 1),
  routeKind: 'point-to-point' as const,
  points: Array.from({ length: 13 }, (_, index) => ({
    x: index * 100,
    y: 0,
    surface: 'street' as const,
  })),
  recoveryCheckpoints: [0.25, 0.5, 0.75],
}
const path = buildRoadPath(stage.points, stage.terrain, undefined, 'point-to-point')
const race = createRace({ path, routeKind: 'point-to-point', recoveryCheckpoints: stage.recoveryCheckpoints,
  playerCar: 'blue', difficulty: 'normal', laps: 1 })

function straightGhost(time: number, endX = path.totalLength): GhostRun {
  return {
    car: 'blue',
    time,
    frames: Array.from({ length: Math.ceil(endX / 100) + 1 }, (_, index) => {
      const x = Math.min(index * 100, endX)
      return { t: time * x / endX, x, y: 0, angle: 0, z: 0, structureRunId: null }
    }),
  }
}

it('interpolates each ordered checkpoint crossing during linear playback and ends at ghost time', () => {
  const splits = ghostPlaybackSplits(race, straightGhost(4))

  expect(splits).toHaveLength(4)
  expect(splits?.[0]).toBeCloseTo(1, 1)
  expect(splits?.[1]).toBeCloseTo(2, 1)
  expect(splits?.[2]).toBeCloseTo(3, 1)
  expect(splits?.[3]).toBe(4)
})

function recoveredStraightGhost(): { run: GhostRun; delay: number } {
  const base = straightGhost(4)
  // A real recovery lands on a compiled road sample. Move back across CP 1
  // by more than the playback's ordinary 24-sample search window.
  const landing = path.points[30]
  if (!landing) throw new Error('Missing recovery sample')
  const pose = { x: landing.x, y: landing.y, angle: 0, z: 0, structureRunId: null }
  const resumeAt = 3
  const delay = resumeAt - landing.x / 300
  return {
    delay,
    run: {
      ...base, time: base.time + delay,
      frames: [
        ...base.frames.filter(frame => frame.x <= 500),
        { ...pose, t: 2, cut: true },
        { ...pose, t: resumeAt },
        ...base.frames.filter(frame => frame.x > landing.x).map(frame => ({ ...frame, t: frame.t + delay })),
      ],
    },
  }
}

function skippedCheckpointGhost(): GhostRun {
  const base = straightGhost(4)
  return {
    ...base,
    // The teleport moves from x=500 to 700, bypassing CP 2 at x=600.
    // Nothing afterwards returns to that gate.
    frames: base.frames.filter(frame => frame.x !== 600)
      .map(frame => frame.x === 700 ? { ...frame, cut: true } : frame),
  }
}

it('continues checkpoint timing after a backward recovery and includes the lost time', () => {
  const { run, delay } = recoveredStraightGhost()
  const splits = ghostPlaybackSplits(race, run)

  expect(splits).toHaveLength(4)
  expect(splits?.[0]).toBeCloseTo(1, 1)
  expect(splits?.[1]).toBeCloseTo(2 + delay, 1)
  expect(splits?.[2]).toBeCloseTo(3 + delay, 1)
  expect(splits?.[3]).toBe(run.time)
})

it('rejects crossings consisting only of a recovery teleport and incomplete runs', () => {
  expect(ghostPlaybackSplits(race, skippedCheckpointGhost())).toBeUndefined()
  expect(ghostPlaybackSplits(race, straightGhost(4, path.totalLength * 0.8))).toBeUndefined()
})

it('uses the driving order and cumulative lap times on a reversed circuit, including after recovery', () => {
  const track = createStarterTrack(asTrackId('reversed'), 1)
  const circuit = buildRoadPath(track.points, track.terrain, undefined, 'circuit', true)
  const reversed = createRace({ path: circuit, reversed: true, playerCar: 'red', difficulty: 'normal',
    laps: 2, recoveryCheckpoints: [.2, .7] })
  const count = circuit.points.length
  const frames = Array.from({ length: count * 2 + 1 }, (_, i) => {
    const point = circuit.points[(count - i % count) % count]
    if (!point) throw new Error('Missing road sample')
    return { x: point.x, y: point.y, z: 0, t: i, angle: 0, structureRunId: null }
  })
  const first = count - Math.round(count * .7)
  const second = count - Math.round(count * .2)
  expect(ghostPlaybackSplits(reversed, { frames, car: 'red', time: count * 2 }))
    .toEqual([first, second, count, count + first, count + second, count * 2])

  // Rewind behind CP 1 after its first accepted crossing. The repeated CP 1
  // must not advance the replay's lap/gate sequence.
  const cutIndex = first + Math.floor((second - first) / 2)
  const landingIndex = Math.max(1, first - 2)
  const landing = frames[landingIndex]
  if (!landing) throw new Error('Missing reverse recovery sample')
  const delay = cutIndex - landingIndex + 10
  const recovered = [
    ...frames.slice(0, cutIndex + 1),
    { ...landing, t: cutIndex + 1, cut: true },
    ...frames.slice(landingIndex).map(frame => ({ ...frame, t: frame.t + delay })),
  ]
  expect(ghostPlaybackSplits(reversed, { frames: recovered, car: 'red', time: count * 2 + delay }))
    .toEqual([first, second + delay, count + delay, count + first + delay, count + second + delay, count * 2 + delay])
})

function ghostCheckpoint(origin: GhostOrigin, run: GhostRun, gate = 1) {
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => false, removeTrack: () => false },
    random: { next: () => .5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
    ghostStore: { load: () => origin === 'personal' ? run : null, record: () => false },
  })
  const external = origin === 'creator' || origin === 'friend'
  const track = {
    ...stage,
    ...(external ? { creatorChallenge: { ...run, laps: 1 as const } } : {}),
    ...(origin === 'friend' ? { inboxChallengeOrigin: { id: `1234567890123:${'a'.repeat(64)}`, owner: 'friend' } } : {}),
  }
  const input = { steering: 0, throttle: 1, braking: false }
  try {
    session.start(track, {
      car: 'blue', laps: 1, difficulty: 'normal', mode: 'ghost',
      ...(origin === 'creator' ? { ghostOpponent: 'creator' as const } : {}),
      ...(origin === 'weekly' ? { weeklyGhost: run, weeklyGhostName: 'Leader' } : {}),
    })
    session.advance(3.7, input)
    for (let tick = 0; tick < 3600 && session.snapshot().telemetry.latestSplit?.gate !== gate; tick++) {
      session.advance(1 / 60, input)
    }
    const snapshot = session.snapshot()
    expect(snapshot.ghostOrigin).toBe(origin)
    expect(snapshot.ghostTime).toBe(run.time)
    expect(snapshot.telemetry.latestSplit?.gate).toBe(gate)
    return snapshot
  } finally {
    session.destroy()
  }
}

it.each(GHOST_ORIGINS)('compares a splitless %s ghost at the first checkpoint', origin => {
  const { telemetry } = ghostCheckpoint(origin, straightGhost(4))

  expect(telemetry.ghostGap).not.toBeNull()
  expect(telemetry.ghostGap).toBeCloseTo((telemetry.latestSplit?.time ?? 0) - 1, 1)
})

it('prefers complete stored splits over reconstructed timing', () => {
  const run = { ...straightGhost(4), splits: [.5, 2, 3, 4] }
  const { telemetry } = ghostCheckpoint('personal', run)

  expect(telemetry.ghostGap).toBeCloseTo((telemetry.latestSplit?.time ?? 0) - .5)
})

it('reconstructs an incomplete stored checkpoint sequence', () => {
  const run = { ...straightGhost(4), splits: [.5, 4] }
  const { telemetry } = ghostCheckpoint('creator', run)

  expect(telemetry.ghostGap).not.toBeNull()
  expect(telemetry.ghostGap).toBeCloseTo((telemetry.latestSplit?.time ?? 0) - 1, 1)
})

it.each(GHOST_ORIGINS)('compares a %s ghost at the next gate after its recovery', origin => {
  const { run, delay } = recoveredStraightGhost()
  const { telemetry } = ghostCheckpoint(origin, run, 2)

  expect(telemetry.ghostGap).not.toBeNull()
  expect(telemetry.ghostGap).toBeCloseTo((telemetry.latestSplit?.time ?? 0) - (2 + delay), 1)
})

it('does not invent a checkpoint gap across a teleport that skipped the checkpoint', () => {
  expect(ghostCheckpoint('personal', skippedCheckpointGhost()).telemetry.ghostGap).toBeNull()
})

it('compares a real Cup replay before finish without changing the proof or rival frames', async () => {
  const setup = { car: 'blue' as const, laps: 1, seed: 123, cup: {
    attemptId: '12345678-1234-1234-1234-123456789abc', revision: 'a'.repeat(64),
    roundIndex: 0, lighting: 'day' as const, weather: 'clear' as const,
  } }
  const content = JSON.stringify({ ...stage, id: `official-event-${setup.cup.revision}`, origin: 'seeded' })
  const result = await simulateReplay(content, setup, [[3600, 0, 1, 0, 0]])
  if (!result.finished) throw new Error(result.reason)
  const run = { car: setup.car, frames: result.frames, time: result.timeMicros / 1_000_000 }
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => false, removeTrack: () => false },
    random: { next: () => .5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
  })
  session.startProofCapture(stage, setup, { run, name: 'Leader' })
  const input = { steering: 0, throttle: 1, braking: false }
  session.advance(3.7, input)
  for (let tick = 0; tick < result.ticks && !session.snapshot().telemetry.latestSplit; tick++) {
    session.advance(1 / 60, input)
  }
  const { telemetry } = session.snapshot()
  expect(telemetry.latestSplit?.gate).toBe(1)
  expect(telemetry.ghostGap).toBeCloseTo(0, 2)
  for (let tick = 0; tick < result.ticks && !session.snapshot().result; tick++) session.advance(1 / 60, input)
  const proof = session.proofCaptureResult()
  if (proof?.status !== 'complete') throw new Error('Missing Cup proof')
  expect(await simulateReplay(content, setup, proof.controls)).toEqual(result)
  expect(run).not.toHaveProperty('splits')
  session.destroy()
})
