import { describe, expect, it } from 'vitest'
import { asTrackId, type Vector2 } from '@/domain/model'
import {
  advanceDriftProgress, createDriftCourse, DRIFT_HALF_WIDTH, type DriftCourse, type DriftProgress,
  initialDriftProgress, recoverDriftProgress,
} from '@/domain/race/driftCourse'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { requireFixture } from '../fixtures/requireFixture'

const terrain = createStarterTrack(asTrackId('drift-course-tests'), 1).terrain

function path(points: readonly (readonly [number, number])[], closed = false): RoadPath {
  return buildRoadPath(points.map(([x, y]) => ({ x, y, surface: 'street' })), terrain,
    undefined, closed ? 'circuit' : 'point-to-point')
}

function straight(length = 960): DriftCourse {
  return createDriftCourse(path([[0, 0], [length, 0]]), 1)
}

function drive(course: DriftCourse, points: readonly Vector2[], previous = initialDriftProgress(course)): DriftProgress {
  let state = previous
  for (let index = 1; index < points.length; index++) {
    state = advanceDriftProgress(course, state, requireFixture(points[index - 1]), requireFixture(points[index]))
  }
  return state
}

function driveStraight(course: DriftCourse, end: number, y = 0): DriftProgress {
  return drive(course, [{ x: 0, y }, ...[1, 2, 3, 4].map(i => ({ x: i * end / 4, y }))])
}

const circuit = path([
  [0, 0], [225, 0], [430, 0], [535, 125], [525, 335], [415, 440], [165, 440], [20, 375],
  [-65, 245], [-63, 85], [0, 0],
], true)

function circuitSamples(reversed: boolean): readonly Vector2[] {
  const start = requireFixture(circuit.points[0])
  const remaining = circuit.points.slice(1)
  return [start, ...(reversed ? remaining.reverse() : remaining), start]
}

function cornersAlong(course: DriftCourse, points: readonly Vector2[]): number[] {
  let state = initialDriftProgress(course)
  const corners: number[] = []
  for (let index = 1; index < points.length; index++) {
    state = advanceDriftProgress(course, state, requireFixture(points[index - 1]), requireFixture(points[index]))
    corners.push(state.corner)
  }
  return corners
}

describe('Drift course progress', () => {
  it('uses the entire visible width and exact swept finish time', () => {
    const course = straight()
    const y = DRIFT_HALF_WIDTH - 0.01
    const approach = driveStraight(course, 950, y)
    const result = advanceDriftProgress(course, approach, { x: 950, y }, { x: 980, y })

    expect(approach.gate).toBe(3)
    expect(result).toMatchObject({ finished: true, advancing: true, inBounds: true, gate: 4, distance: 960 })
    expect(result.finishFraction).toBeCloseTo(1 / 3)
    expect(advanceDriftProgress(course, result, { x: 980, y }, { x: 985, y })).toBe(result)
    expect(requireFixture(course.gates.at(-1))).toMatchObject({ kind: 'finish', left: { x: 960, y: 72 }, right: { x: 960, y: -72 } })
  })

  it('does not accept an out-of-width finish or drive a finish in reverse', () => {
    const course = straight()
    const approach = driveStraight(course, 945)
    const outOfBounds = DRIFT_HALF_WIDTH + 0.01
    const missed = drive(course, [
      { x: 945, y: 0 }, { x: 951, y: outOfBounds }, { x: 970, y: outOfBounds }, { x: 975, y: 0 },
    ], approach)
    const backward = advanceDriftProgress(course, missed, { x: 975, y: 0 }, { x: 950, y: 0 })
    const finish = advanceDriftProgress(course, backward, { x: 950, y: 0 }, { x: 970, y: 0 })

    expect(missed).toMatchObject({ finished: false, gate: 3, advancing: false })
    expect(backward).toMatchObject({ finished: false, gate: 3, advancing: false })
    expect(finish).toMatchObject({ finished: true, gate: 4, finishFraction: 0.5 })
  })

  it('requires skipped checkpoints to be driven through in order', () => {
    const course = straight()
    const approach = driveStraight(course, 210)
    const y = DRIFT_HALF_WIDTH + 8
    const skipped = drive(course, [{ x: 210, y: 0 }, { x: 225, y }, { x: 270, y }, { x: 280, y: 0 }], approach)
    const nextGate = advanceDriftProgress(course, skipped, { x: 280, y: 0 }, { x: 510, y: 0 })
    const recovered = drive(course, [{ x: 510, y: 0 }, { x: 310, y: 0 }, { x: 225, y: 0 }, { x: 245, y: 0 }], nextGate)

    expect(nextGate).toMatchObject({ gate: 0, finished: false, advancing: false, inBounds: true })
    expect(nextGate.distance).toBeLessThan(240)
    expect(recovered).toMatchObject({ gate: 1, advancing: true })
  })

  it('resumes a clean slide opportunity after re-entry and keeps its high-water mark during a reversal', () => {
    const course = straight()
    const approach = driveStraight(course, 100)
    const wide = advanceDriftProgress(course, approach, { x: 100, y: 0 }, { x: 107, y: 74 })
    const rejoined = advanceDriftProgress(course, wide, { x: 107, y: 74 }, { x: 110, y: 68 })
    const fresh = advanceDriftProgress(course, rejoined, { x: 110, y: 68 }, { x: 120, y: 60 })
    const backward = advanceDriftProgress(course, fresh, { x: 120, y: 60 }, { x: 110, y: 60 })
    const repeated = advanceDriftProgress(course, backward, { x: 110, y: 60 }, { x: 120, y: 60 })

    expect(wide.inBounds).toBe(false)
    expect(rejoined).toMatchObject({ inBounds: true, advancing: false })
    expect(fresh).toMatchObject({ inBounds: true, advancing: true, distance: 120 })
    expect(repeated).toMatchObject({ inBounds: true, advancing: false, distance: fresh.distance })
  })

  it('reattaches after a long excursion within the current gate interval without granting an eligible tick', () => {
    const course = straight(1600)
    const approach = driveStraight(course, 65)
    const offCourse = drive(course, [{ x: 65, y: 0 }, { x: 65, y: 95 }, { x: 285, y: 95 }], approach)
    const rejoined = advanceDriftProgress(course, offCourse, { x: 285, y: 95 }, { x: 285, y: 65 })
    const next = advanceDriftProgress(course, rejoined, { x: 285, y: 65 }, { x: 295, y: 65 })

    expect(offCourse).toMatchObject({ inBounds: false, gate: 0, distance: 65 })
    expect(rejoined).toMatchObject({ inBounds: true, advancing: false, gate: 0, distance: 285 })
    expect(next).toMatchObject({ inBounds: true, advancing: true, gate: 0, distance: 295 })
  })

  it('recovers at the last accepted stop without reopening distance already driven', () => {
    const course = straight()
    const approach = driveStraight(course, 330)
    const recovered = recoverDriftProgress(course, approach)
    const repeated = advanceDriftProgress(course, recovered, { x: 240, y: 0 }, { x: 325, y: 0 })
    const fresh = advanceDriftProgress(course, repeated, { x: 325, y: 0 }, { x: 335, y: 0 })
    const start = recoverDriftProgress(course, driveStraight(course, 100))

    expect(recovered).toMatchObject({ inBounds: true, advancing: false, gate: 1, distance: 330, routeDistance: 240 })
    expect(repeated).toMatchObject({ advancing: false, gate: 1, distance: 330 })
    expect(fresh).toMatchObject({ advancing: true, gate: 1, distance: 335 })
    expect(start).toMatchObject({ gate: 0, distance: 100, cursor: 0, routeDistance: 0 })
  })

  it.each([40, 120])('accepts several ordered gates in one sweep across a %s-unit course', length => {
    const course = straight(length)
    const finish = advanceDriftProgress(course, initialDriftProgress(course), { x: 0, y: 0 }, { x: length / 0.8, y: 0 })

    expect(finish).toMatchObject({ inBounds: true, finished: true, gate: 4, distance: length })
    expect(finish.finishFraction).toBeCloseTo(0.8)
  })

  it.each([false, true])('requires both circuit laps and gives the next lap fresh distance, reversed=%s', reversed => {
    const course = createDriftCourse(circuit, 2, reversed)
    const points = circuitSamples(reversed)
    const lapOne = drive(course, points)
    const firstTickLapTwo = drive(course, points.slice(0, 2), lapOne)
    const finished = drive(course, points, lapOne)

    expect(lapOne).toMatchObject({ lap: 2, gate: 4, finished: false })
    expect(firstTickLapTwo).toMatchObject({ lap: 2, advancing: true })
    expect(firstTickLapTwo.distance).toBeGreaterThan(course.length)
    expect(finished).toMatchObject({ lap: 2, gate: 8, finished: true, distance: course.length * 2 })
  })

  it.each([false, true])('keeps a seam-spanning bend joined across the lap line, reversed=%s', reversed => {
    const course = createDriftCourse(circuit, 2, reversed)
    const points = circuitSamples(reversed)
    const corners = cornersAlong(course, [...points, ...points.slice(1, 6)])
    const first = requireFixture(corners[1])
    const before = requireFixture(corners[points.length - 3])
    const after = requireFixture(corners[points.length + 1])

    expect(Math.sign(before)).toBe(reversed ? -1 : 1)
    expect(after).toBe(before)
    expect(first).not.toBe(after)
  })

  it('does not award progress for cutting onto the other branch of a hairpin', () => {
    const hairpin = path([[0, 0], [180, 0], [360, 0], [460, 70], [460, 170], [360, 240], [180, 240], [0, 240]])
    const course = createDriftCourse(hairpin, 1)
    const start = requireFixture(hairpin.points[0])
    const together = drive(course, [start, { x: 180, y: 0 }])
    const cut = advanceDriftProgress(course, together, { x: 180, y: 0 }, { x: 180, y: 240 })
    const farArm = advanceDriftProgress(course, cut, { x: 180, y: 240 }, { x: 160, y: 240 })

    expect(cut).toMatchObject({ inBounds: false, advancing: false, gate: together.gate, distance: together.distance })
    expect(farArm).toMatchObject({ inBounds: true, advancing: false, gate: together.gate, distance: together.distance })
    expect(drive(course, hairpin.points).finished).toBe(true)
  })

  it('detects distinct bends and ignores shallow centerline wiggles', () => {
    const bends = path([
      [0, 0], [150, 2], [300, 0], [455, 0], [550, 100], [550, 230], [450, 330], [210, 330],
      [100, 430], [100, 560], [220, 640], [430, 640],
    ])
    const corners = cornersAlong(createDriftCourse(bends, 1), bends.points)
    const firstStraight = corners.slice(0, 50)
    const nonzero = new Set(corners.filter(Boolean))

    expect(firstStraight.every(corner => corner === 0)).toBe(true)
    expect([...nonzero].some(corner => corner > 0)).toBe(true)
    expect([...nonzero].some(corner => corner < 0)).toBe(true)
  })

  it('treats the sprint’s tightening hairpin as one of three bends', () => {
    const sprint = path([[140, 770], [390, 770], [565, 695], [680, 505], [850, 440], [1020, 526],
      [1190, 609], [1360, 574], [1450, 424], [1402, 268], [1270, 217], [1020, 217]])
    const course = createDriftCourse(sprint, 1)
    const corners = cornersAlong(course, sprint.points)

    expect([...new Set(corners.filter(Boolean))]).toEqual([-1, 2, -3])
  })
})
