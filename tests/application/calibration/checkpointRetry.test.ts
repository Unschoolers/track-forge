// @vitest-environment node
import { expect, it } from 'vitest'
import { approachEdit } from '@/application/calibration/lineSearch'
import { checkpointRetry, driftLead, driftTurn, raceLead, raceSplits, raceTurn } from '@/application/calibration/checkpointRetry'
import { LapTiming } from '@/application/race/lapTiming'

it('uses the Training lap and sector clock including fractional gate times across a lap boundary', () => {
  const timing = new LapTiming([5, 9, 13, 18], 2)
  const times = [5, 9, 12.875, 19]
  let splits: ReturnType<typeof raceSplits> = []
  for (const [i, time] of times.entries()) {
    const lap = Math.floor(i / 2)
    const gate = i % 2 + 1
    timing.accept(lap, gate, time)
    splits = raceSplits(splits, [{ type: 'gate-crossed', vehicleId: 'solo', lap, gate, time }], Math.ceil(time * 60), 2, 200)
    if (i === 2) expect(timing.gap).toBe(-0.125)
  }
  const targets = [5, 9, 13, 18].map(elapsed => ({ tick: elapsed * 60, elapsed, speed: 190 }))
  expect(checkpointRetry(splits, targets, 1140, raceLead)).toEqual({ start: 773, end: 1140, gain: 0.125 })
  expect(checkpointRetry(splits.slice(0, 2), targets, 540, raceLead)).toBeUndefined()
})

it('can prefer a slower scoring slide over the faster Race exit, while protecting the chain and finish clock', () => {
  const earlier = { tick: 100, elapsed: 100, score: { banked: 90, pending: 0, multiplier: 2 } }
  const wider = { tick: 140, elapsed: 140, score: { banked: 80, pending: 50, multiplier: 2 } }
  const fastExit = { tick: 100, elapsed: 1, speed: 180 }
  const wideExit = { tick: 140, elapsed: 2, speed: 160 }
  expect(raceLead(fastExit, wideExit)).toBe(1)
  expect(raceLead(wideExit, fastExit)).toBe(0)
  expect(raceLead({ ...fastExit, speed: 120 }, wideExit)).toBe(0)
  expect(driftLead(wider, earlier, 41)).toBe(40)
  expect(driftLead(wider, earlier, 40)).toBe(0)
  expect(driftLead({ ...wider, score: { ...wider.score, multiplier: 1 } }, earlier, 41)).toBe(0)
})

it('can move braking before a gate, while a Drift transition follows the signed bend despite opposite lock', () => {
  const sector = { start: 80, end: 120, gain: 1 }
  const inputs = Array.from({ length: 120 }, (_, i) => ({ steering: i < 86 ? 0.6 : -0.6, throttle: 1, braking: i === 83 }))
  const turn = raceTurn(inputs, sector)
  expect(turn).toBe(83)
  const edit = approachEdit({ start: 0, end: 12, branch: true, channel: 'brake', delta: 0.35 }, sector, turn)
  expect(edit.start).toBeLessThan(sector.start)
  expect(edit.end - edit.start).toBe(12)
  const samples = [72, 80, 88, 96, 104].map(ticks => ({ ticks, progress: { corner: ticks < 96 ? 1 : -2 } }))
  expect(driftTurn(samples, sector)).toBe(96)
  expect(driftTurn(samples, { ...sector, end: 95 })).toBeUndefined()
})
