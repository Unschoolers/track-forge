import { expect, it } from 'vitest'
import { LapTiming } from '@/application/race/lapTiming'

it('tracks gate splits and compares cumulative time without inventing legacy gaps', () => {
  const timing = new LapTiming([1, 2, 3, 4])
  timing.accept(0, 1, 1.2)
  expect(timing.gap).toBeCloseTo(0.2)
  timing.accept(0, 2, 2.2)
  timing.accept(0, 3, 3.2)
  timing.accept(0, 4, 4.2)
  expect(timing.bestLap).toBeCloseTo(4.2)
  expect(timing.splits).toEqual([1.2, 2.2, 3.2, 4.2])
  const legacy = new LapTiming()
  legacy.accept(0, 1, 1)
  expect(legacy.gap).toBeNull()
})

import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { RaceSession } from '@/application/race/raceSession'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
import type { RaceStep } from '@/domain/race/raceEngine'

it('records real session gate crossings and compares a subsequent ghost race', () => {
  const data = new Map<string, string>()
  const store = new BrowserGhostRepository({ get: (k) => data.get(k) ?? null,
    set: (k, v) => { data.set(k, v); return true }, remove: (k) => data.delete(k) })
  const track = createStarterTrack(asTrackId('splits'), 1)
  const setup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 1 }
  let gate = 0
  let interval = 1
  const step: RaceStep = (state) => {
    gate++
    const finish = gate === 4
    return { state: { ...state, elapsed: gate * interval, phase: finish ? 'finished' : 'running',
      vehicles: state.vehicles.map((v) => v.player ? { ...v, x: v.x + gate,
        nextSector: (finish ? 1 : gate + 1) as 1 | 2 | 3 | 4,
        lap: finish ? 1 : 0, finishedAt: finish ? gate * interval : null } : v) },
      events: [{ type: 'gate-crossed', vehicleId: 'player', gate: gate as 1 | 2 | 3 | 4, lap: 0, time: gate * interval }, ...(finish ? [{ type: 'race-finished' as const, reason: 'finished' as const }] : [])] }
  }
  const session = new RaceSession({ ghostStore: store, step,
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    random: { next: () => 0.5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} } })
  const input = { steering: 0, throttle: 1, braking: false }
  session.start(track, setup)
  session.advance(3.7, input)
  for (let i = 0; i < 4; i++) session.advance(1 / 60, input)
  expect(store.load(track, setup)?.splits).toEqual([1, 2, 3, 4])
  gate = 0
  interval = 1.2
  session.start(track, { ...setup, mode: 'ghost' })
  session.advance(3.7, input)
  session.advance(1 / 60, input)
  expect(session.snapshot().telemetry.ghostGap).toBeCloseTo(0.2)
  session.destroy()
})

it('keeps and resumes cumulative ghost gaps after recovery without recording invalid lap timing', () => {
  const timing = new LapTiming([1, 2, 3, 4, 5, 6, 7, 8], 4)
  timing.accept(0, 1, 1.2)
  timing.recover()
  expect(timing.currentLap(2)).toBeNull()
  expect(timing.gap).toBeCloseTo(.2)
  timing.accept(0, 2, 3.3)
  expect(timing.gap).toBeCloseTo(1.3)
  timing.accept(0, 3, 4.3)
  timing.accept(0, 4, 5.3)
  expect(timing.lastLap).toBeNull()
  expect(timing.bestLap).toBeNull()
  expect(timing.currentLap(6.3)).toBe(1)
  timing.accept(1, 1, 6.3)
  expect(timing.gap).toBeCloseTo(1.3)
  timing.accept(1, 2, 7.3)
  timing.accept(1, 3, 8.3)
  timing.accept(1, 4, 9.3)
  expect(timing.lastLap).toBeCloseTo(4)
  expect(timing.bestLap).toBeCloseTo(4)
  expect(timing.splits).toEqual([1.2])
  expect(timing.complete(2)).toBeUndefined()
  const restarted = new LapTiming([1, 2, 3, 4])
  expect(restarted.currentLap(0)).toBe(0)
  expect(restarted.bestLap).toBeNull()
  restarted.accept(0, 1, 0.9)
  expect(restarted.gap).toBeCloseTo(-0.1)
})

it('clears the comparison when an abandoned first lap removes every accepted checkpoint', () => {
  const timing = new LapTiming([1, 2, 3, 4])
  timing.accept(0, 1, 1.2)
  timing.accept(0, 2, 2.3)
  timing.abandonLap(0)
  expect(timing.accepted).toEqual([])
  expect(timing.gap).toBeNull()
  timing.accept(0, 1, 3)
  expect(timing.gap).toBe(2)
  expect(timing.complete(1)).toBeUndefined()
})

it('restores the preceding accepted lap comparison when abandoning a later lap', () => {
  const timing = new LapTiming([1, 2, 3, 4, 5, 6, 7, 8], 4)
  timing.accept(0, 1, 1.2)
  timing.accept(0, 2, 2.3)
  timing.accept(0, 3, 3.4)
  timing.accept(0, 4, 4.5)
  timing.accept(1, 1, 6)
  timing.abandonLap(1)
  expect(timing.accepted.at(-1)).toEqual({ lap: 0, gate: 4, time: 4.5 })
  expect(timing.gap).toBe(.5)
  timing.accept(1, 1, 7)
  expect(timing.gap).toBe(2)
  expect(timing.bestLap).toBe(4.5)
  expect(timing.complete(2)).toBeUndefined()
})

it('keeps the last checkpoint gap through real manual recovery and includes elapsed recovery time at the next checkpoint', () => {
  const data = new Map<string, string>()
  const store = new BrowserGhostRepository({ get: (k) => data.get(k) ?? null,
    set: (k, v) => { data.set(k, v); return true }, remove: (k) => data.delete(k) })
  const stage = {
    ...createStarterTrack(asTrackId('recovery-gap-stage'), 1),
    routeKind: 'point-to-point' as const,
    points: Array.from({ length: 13 }, (_, index) => ({
      x: index * 100, y: 0, surface: 'street' as const,
    })),
    recoveryCheckpoints: [.25, .5, .75],
  }
  const setup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 1, mode: 'ghost' as const }
  const frames = [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 60, x: 1200, y: 0, angle: 0, z: 0, structureRunId: null }]
  expect(store.record(stage, setup, 60, frames, [15, 30, 45, 60])).toBe(true)
  const session = new RaceSession({ ghostStore: store,
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    random: { next: () => .5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
  })
  const input = { steering: 0, throttle: 1, braking: false }
  const advanceToGate = (gate: number) => {
    for (let tick = 0; tick < 3600 && (session.snapshot().telemetry.latestSplit?.gate ?? 0) < gate; tick++) {
      session.advance(1 / 60, input)
    }
    const split = session.snapshot().telemetry.latestSplit
    if (split?.gate !== gate) throw new Error(`Expected checkpoint ${gate}`)
    return split
  }
  try {
    session.start(stage, setup)
    session.advance(3.7, input)
    const first = advanceToGate(1)
    const gap = session.snapshot().telemetry.ghostGap
    expect(gap).toBeCloseTo(first.time - 15)
    session.resetPlayer()
    expect(session.snapshot().playerRecovered).toBe(true)
    expect(session.snapshot().telemetry.latestSplit).toEqual(first)
    expect(session.snapshot().telemetry.ghostGap).toBe(gap)
    const second = advanceToGate(2)
    expect(session.snapshot().telemetry.ghostGap).toBeCloseTo(second.time - 30)
    expect(session.snapshot().telemetry.currentLapTime).toBeNull()
    advanceToGate(4)
    expect(session.snapshot().result?.outcome).toBe('finished')
    expect(session.snapshot().result?.ghostSaved).toBe(true)
    expect(session.snapshot().telemetry.bestLapTime).toBeNull()
    const coaching = session.coaching()
    expect(coaching?.estimated).toBe(false)
    expect(coaching?.laps[0]?.map(sector => sector.reference)).toEqual([15, 15, 15, 15])
    expect(coaching?.laps[0]?.at(-1)?.to).toBe((coaching?.route.path.points.length ?? 0) - 1)
    const saved = store.load(stage, setup)
    expect(saved?.frames.some(frame => frame.cut)).toBe(true)
    expect(saved?.splits).toBeUndefined()

    // The next run races against the real recovered replay we just recorded.
    session.restart()
    session.advance(3.7, input)
    expect(session.coaching()).toBeUndefined()
    const replayedFirst = advanceToGate(1)
    expect(session.snapshot().ghostTime).toBe(saved?.time)
    expect(session.snapshot().telemetry.ghostGap).toBeCloseTo(replayedFirst.time - first.time, 1)
    session.resetPlayer()
    expect(session.snapshot().playerRecovered).toBe(true)
    const replayedSecond = advanceToGate(2)
    expect(session.snapshot().telemetry.ghostGap).toBeCloseTo(replayedSecond.time - second.time, 1)
    advanceToGate(4)
    expect(session.coaching()?.estimated).toBe(true)
  } finally {
    session.destroy()
  }
})

it('rejects malformed split metadata but accepts legacy pose-only runs', () => {
  const data = new Map<string, string>()
  const store = new BrowserGhostRepository({ get: (k) => data.get(k) ?? null,
    set: (k, v) => { data.set(k, v); return true }, remove: (k) => data.delete(k) })
  const track = createStarterTrack(asTrackId('legacy'), 1)
  const setup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 1 }
  const frames = [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 4, x: 1, y: 1, angle: 0, z: 0, structureRunId: null }]
  expect(store.record(track, setup, 4, frames, [1, 3, 2, 4])).toBe(false)
  expect(store.record(track, setup, 4, frames, [1, 2, 4])).toBe(true)
  expect(store.load(track, setup)?.splits).toEqual([1, 2, 4])
  // A pose-only replay remains supported for a separate race revision.
  const oldTrack = { ...track, raceRevision: 2 }
  expect(store.record(oldTrack, setup, 4, frames)).toBe(true)
  expect(store.load(oldTrack, setup)?.splits).toBeUndefined()
})
