import { expect, it } from 'vitest'
import { createDriftQuestTracker, validDriftQuestEvidence } from '@/domain/race/driftQuestEvidence'
import { advanceDriftScore, initialDriftScore, type DriftScoreTick } from '@/domain/race/driftScoring'

function replay(bendCount = 6) {
  const tracker = createDriftQuestTracker({ bendCount, laps: 1 })
  let score = initialDriftScore()
  function drive(corner: number, ticks = 12, changes: Partial<DriftScoreTick> = {}) {
    const input = { corner, eligible: true, outOfBounds: false, recovered: false, finished: false, ...changes }
    for (let index = 0; index < ticks; index++) {
      const before = score
      score = advanceDriftScore(score, input)
      tracker.step(before, score, !input.outOfBounds, input.recovered)
    }
    return tracker.result()
  }
  return {
    drive,
    link: (...corners: number[]) => { for (const corner of corners) drive(corner) },
    settle: (ticks = 9) => drive(0, ticks, { eligible: false }),
  }
}

it('credits only the highest banked tier of a single chain, including multiple 3× slides', () => {
  const run = replay()
  run.link(1, 2)
  expect(run.drive(3)).toEqual({ clean: true, skill: false, hunterPoints: 0 })
  expect(run.drive(4).hunterPoints).toBe(1)
  expect(run.drive(5).hunterPoints).toBe(2)
  expect(run.drive(6).hunterPoints).toBe(3)
  expect(run.settle()).toEqual({ clean: true, skill: true, hunterPoints: 3 })
  run.link(2, 3)
  expect(run.settle().hunterPoints).toBe(3)
})

it('adds separate chains after the link window and caps the run at five', () => {
  const run = replay()
  run.link(1, 2, 3)
  expect(run.settle(75).hunterPoints).toBe(1)
  run.link(1, 2, 3, 4)
  expect(run.settle(75).hunterPoints).toBe(3)
  run.link(1, 2, 3, 4, 5)
  expect(run.settle().hunterPoints).toBe(5)
})

it.each([{ outOfBounds: true }, { recovered: true }])('retains banked credit and discards a pending upgrade on %j', reset => {
  const run = replay()
  run.link(1, 2, 3, 4)
  expect(run.drive(4, 1, reset)).toEqual({ clean: false, skill: true, hunterPoints: 1 })
  run.link(1, 2, 3)
  expect(run.settle()).toEqual({ clean: false, skill: true, hunterPoints: 2 })
})

it('banks the newest upgrade even when the last tick qualifies the next bend', () => {
  const run = replay()
  run.link(1, 2, 3, 4)
  run.drive(5, 11)
  expect(run.drive(5, 1, { finished: true }).hunterPoints).toBe(3)
})

it('uses a scoring finish on short courses and excludes a coasting finish', () => {
  const drift = replay(0)
  drift.drive(0)
  expect(drift.drive(0, 1, { finished: true })).toEqual({ clean: true, skill: true, hunterPoints: 1 })
  const coast = replay(2)
  coast.link(1, 2)
  expect(coast.drive(0, 1, { finished: true, eligible: false })).toEqual({ clean: true, skill: false, hunterPoints: 0 })
})

it('rejects unbounded or inconsistent replay evidence at the worker boundary', () => {
  expect(validDriftQuestEvidence({ clean: false, skill: false, hunterPoints: 0 })).toBe(true)
  expect(validDriftQuestEvidence({ clean: true, skill: true, hunterPoints: 5 })).toBe(true)
  for (const hunterPoints of [undefined, 0, -1, 1.5, 6, '3']) {
    expect(validDriftQuestEvidence({ clean: true, skill: true, hunterPoints })).toBe(false)
  }
  expect(validDriftQuestEvidence({ clean: 1, skill: false, hunterPoints: 0 })).toBe(false)
})

function expireWithPendingSlide(bends: number[]) {
  const run = replay()
  run.link(...bends)
  for (let i = 0; i < 9; i++) {
    run.settle(8)
    run.drive(0, 1)
  }
  return run
}

it('credits the earned 2× only when the pending slide banks after link expiry', () => {
  const run = expireWithPendingSlide([1, -2, 3])
  expect(run.settle(8).hunterPoints).toBe(0)
  expect(run.settle(1)).toEqual({ clean: true, skill: true, hunterPoints: 1 })
  const lost = expireWithPendingSlide([1, -2, 3])
  expect(lost.drive(0, 1, { outOfBounds: true }).hunterPoints).toBe(0)
})

it('credits only the unpaid part of a delayed 2.5× and counts the next chain separately', () => {
  const run = expireWithPendingSlide([1, -2, 3, -4])
  expect(run.drive(5, 11).hunterPoints).toBe(1)
  expect(run.drive(5, 1).hunterPoints).toBe(2)
  run.link(-6, 1)
  expect(run.settle().hunterPoints).toBe(3)
})
