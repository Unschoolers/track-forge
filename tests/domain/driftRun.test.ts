import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { type DriftRun, recoverDriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { advanceDriftScore, initialDriftScore } from '@/domain/race/driftScoring'
import type { DriverInput } from '@/domain/race/raceState'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { requireFixture } from '../fixtures/requireFixture'

const { terrain } = createStarterTrack(asTrackId('drift-run-tests'), 1)
const path = buildRoadPath([
	{ x: 0, y: 0, surface: 'street' },
	{ x: 960, y: 0, surface: 'street' },
], terrain, undefined, 'point-to-point')
const drive: DriverInput = { steering: 0, throttle: 1, braking: false }
const neutral: DriverInput = { ...drive, throttle: 0 }

function start(seconds = 10): DriftRun {
	return startDriftRun(path, 'red', 1, seconds)
}

function step(run: DriftRun, ticks: number, input = drive): DriftRun {
	for (let index = 0; index < ticks; index++) run = stepDriftRun(run, input)
	return run
}

function scoredRun(run: DriftRun): DriftRun {
	let score = initialDriftScore()
	for (let tick = 0; tick < 24; tick++) {
		score = advanceDriftScore(score, {
			eligible: true, corner: tick < 12 ? 1 : -2, outOfBounds: false, recovered: false, finished: false,
		})
	}
	return { ...run, score }
}

function driveTo(x: number): DriftRun {
	let run = start()
	while (run.driver.x < x && run.status === 'driving') run = stepDriftRun(run, drive)
	if (run.status !== 'driving') throw new Error(`Could not drive to x=${x}`)
	return run
}

describe('drift run', () => {
	it('accepts a swept finish just before the deadline and gives a finish at zero a DNF', () => {
		const approaching = scoredRun(driveTo(940))
		const finishX = requireFixture(approaching.course.gates.at(-1)).center.x
		const tickDistance = stepDriftRun(approaching, drive).driver.x - approaching.driver.x
		const onDeadlineTick = { ...approaching, ticks: approaching.limitTicks - 1 }
		const earlyDriver = { ...approaching.driver, x: finishX - tickDistance * 0.99 }
		const early = stepDriftRun({ ...onDeadlineTick, driver: earlyDriver }, drive)
		expect(early.progress.finishFraction).toBeCloseTo(0.99, 8)
		expect(early).toMatchObject({ status: 'finished', score: { banked: 50, pending: 0 } })
		expect(stepDriftRun(early, drive)).toBe(early)

		const exactDriver = { ...approaching.driver, x: finishX - tickDistance }
		const exact = stepDriftRun({ ...onDeadlineTick, driver: exactDriver }, drive)
		expect(exact.progress.finishFraction).toBe(1)
		expect(exact).toMatchObject({ status: 'dnf', score: { banked: 20, pending: 0 } })
	})

	it('freezes on timeout and starts a clean attempt on retry', () => {
		const initial = start(1)
		const beforeDeadline = step(initial, initial.limitTicks - 1, neutral)
		expect(beforeDeadline.status).toBe('driving')
		const timeout = stepDriftRun(scoredRun(beforeDeadline), neutral)
		expect(timeout).toMatchObject({ status: 'dnf', ticks: 60, score: { banked: 20, pending: 0 } })
		expect(stepDriftRun(timeout, drive)).toBe(timeout)
		expect(recoverDriftRun(timeout)).toBe(timeout)
		const retry = start(1)
		expect(retry).toEqual(initial)
		expect(stepDriftRun(retry, drive)).toMatchObject({ status: 'driving', ticks: 1 })
	})

	it('ignores boost requests during a brake release and subsequent throttle', () => {
		const moving = driveTo(110)
		const braking = step(moving, 5, { ...drive, steering: 1, braking: true })
		const turning = { ...drive, steering: 1 }
		const ordinary = step(braking, 36, turning)
		const requestingBoost = step(braking, 36, { ...turning, boostRequested: true })
		expect(requestingBoost).toEqual(ordinary)
		expect(requestingBoost.driver.driftBoost).toBeUndefined()
	})

	it('keeps street traction outside the cones while forfeiting the pending score', () => {
		const running = scoredRun(driveTo(100))
		const inside = stepDriftRun(running, drive)
		const outside = stepDriftRun({
			...running, driver: { ...running.driver, y: DRIFT_HALF_WIDTH + 20 },
		}, drive)
		expect(inside.progress.inBounds).toBe(true)
		expect(outside.progress.inBounds).toBe(false)
		expect(outside.driver).toMatchObject({
			currentSurface: 'street', speed: inside.driver.speed, surfaceGrip: inside.driver.surfaceGrip,
		})
		expect(outside.score).toMatchObject({ banked: 20, pending: 0, multiplier: 1 })
	})

	it('recovers to the last accepted gate without reopening previously driven distance', () => {
		const running = scoredRun(driveTo(320))
		const gate = requireFixture(running.course.gates[running.progress.gate])
		const highWater = running.progress.distance
		expect(running.progress.gate).toBe(1)
		expect(highWater).toBeGreaterThan(gate.distance)

		const recovered = recoverDriftRun(running)
		expect(recovered.driver.x).toBe(gate.center.x)
		expect(recovered.ticks).toBe(running.ticks)
		expect(recovered.score).toMatchObject({ banked: 20, pending: 0, multiplier: 1 })
		const followsOldLine = step(recovered, 15)
		expect(followsOldLine.driver.x).toBeGreaterThan(recovered.driver.x)
		expect(followsOldLine.progress).toMatchObject({ advancing: false, distance: highWater, gate: 1 })
	})
})
