import { bankedDriftSkill, driftSkillGoal } from '@/domain/race/driftSkillGoal'
import { describe, expect, it } from 'vitest'
import {
	advanceDriftScore,
	type DriftScore,
	type DriftScoreTick,
	initialDriftScore,
} from '@/domain/race/driftScoring'

const activeTick: DriftScoreTick = {
	eligible: true,
	corner: 1,
	outOfBounds: false,
	recovered: false,
	finished: false,
}

function step(score: DriftScore, count: number, input: Partial<DriftScoreTick> = {}): DriftScore {
	const tick = { ...activeTick, ...input }
	for (let index = 0; index < count; index++) score = advanceDriftScore(score, tick)
	return score
}

function settle(score: DriftScore, count = 9): DriftScore {
	return step(score, count, { eligible: false })
}

describe('drift scoring', () => {
	it('requires 12 consecutive eligible ticks and credits the whole qualifying run', () => {
		const interrupted = settle(step(initialDriftScore(), 8), 1)
		const beforeQualification = step(interrupted, 11)
		expect(beforeQualification).toMatchObject({ pending: 0, pendingTicks: 0, bankedTicks: 0 })
		expect(step(beforeQualification, 1)).toMatchObject({ banked: 0, pending: 20, pendingTicks: 12, bankedTicks: 0, multiplier: 1 })
		expect(step(beforeQualification, 49).pending).toBe(100)
		expect(step(beforeQualification, 49).pendingTicks).toBe(60)
	})

	it('holds points for eight ineligible ticks and banks once on the ninth', () => {
		const slide = step(initialDriftScore(), 60)
		const settling = settle(slide, 8)
		expect(settling).toMatchObject({ banked: 0, pending: 100, bestSlide: 0, bankedTicks: 0, pendingTicks: 60 })
		const banked = settle(settling, 1)
		expect(banked).toMatchObject({ banked: 100, pending: 0, bestSlide: 100, bankedTicks: 60, pendingTicks: 0 })
		expect(settle(banked, 120)).toMatchObject({ banked: 100, pending: 0, bestSlide: 100 })
	})

	it('carries fractional points between completed slides in the banked total', () => {
		const first = settle(step(initialDriftScore(), 13))
		const second = step(first, 13)
		expect(second).toMatchObject({ banked: 21, pending: 22, bestSlide: 21, multiplier: 1 })
		expect(settle(second)).toMatchObject({ banked: 43, pending: 0, bestSlide: 21 })
	})

	it('banks the previous bend at its own rate when the new bend qualifies', () => {
		const left = step(initialDriftScore(), 120, { corner: -1 })
		const earlyRight = step(left, 11, { corner: 2 })
		expect(earlyRight).toMatchObject({ banked: 0, pending: 200, multiplier: 1 })
		const right = step(earlyRight, 1, { corner: 2 })
		expect(right).toMatchObject({ banked: 200, pending: 30, multiplier: 1.5 })
		const linked = step(step(right, 108, { corner: 2 }), 120, { corner: -3 })
		expect(linked).toMatchObject({ banked: 500, pending: 400, bestSlide: 300, multiplier: 2, bankedTicks: 240, pendingTicks: 120 })
		expect(settle(linked)).toMatchObject({ banked: 900, bestSlide: 400, bankedTicks: 360, pendingTicks: 0 })
	})

	it.each([
		[74, { multiplier: 2, pending: 40 }],
		[75, { multiplier: 1, pending: 20 }],
	])('applies the link window at the first eligible tick after %i idle ticks', (gap, expected) => {
		const linked = step(step(initialDriftScore(), 12), 12, { corner: -2 })
		const next = step(settle(linked, gap), 12, { corner: 3 })
		expect(next).toMatchObject({ banked: 50, ...expected })
	})

	it('does not extend the chain by retrying a previously linked bend', () => {
		const linked = step(step(initialDriftScore(), 12), 12, { corner: -2 })
		const repeated = step(settle(linked), 12)
		expect(repeated).toMatchObject({ banked: 50, pending: 30, multiplier: 1.5 })
		expect(step(settle(repeated), 12)).toMatchObject({ banked: 80, pending: 30, multiplier: 1.5 })
	})

	it('requires fresh consecutive eligible ticks after a brief interruption', () => {
		const slide = step(initialDriftScore(), 12)
		const interrupted = settle(slide, 1)
		const resumed = step(interrupted, 11)
		expect(resumed).toMatchObject({ banked: 0, pending: 20, multiplier: 1 })
		expect(step(resumed, 1)).toMatchObject({ banked: 0, pending: 40, multiplier: 1 })
	})

	it('scores eligible straight slides without adding a bend to the chain', () => {
		const straight = step(initialDriftScore(), 12, { corner: 0 })
		const firstBend = step(straight, 12)
		expect(firstBend).toMatchObject({ banked: 20, pending: 20, multiplier: 1 })
		const continued = step(firstBend, 12, { corner: 0 })
		expect(continued).toMatchObject({ banked: 20, pending: 40, multiplier: 1 })
		expect(step(continued, 12, { corner: -2 })).toMatchObject({ banked: 60, multiplier: 1.5 })
	})

	it('caps the chain at three times the base scoring rate', () => {
		let score = initialDriftScore()
		for (const corner of [1, -2, 3, -4, 5, -6]) score = step(score, 12, { corner })
		expect(score).toMatchObject({ banked: 200, pending: 60, multiplier: 3 })
		expect(settle(score, 75)).toMatchObject({ banked: 260, pending: 0, multiplier: 1 })
	})

	it.each([{ outOfBounds: true }, { recovered: true }])(
		'forfeits only the active slide during settlement when %j',
		(event) => {
			const linked = step(step(initialDriftScore(), 12), 24, { corner: -2 })
			const settling = settle(linked, 8)
			expect(settling).toMatchObject({ banked: 20, pending: 60, multiplier: 1.5, bankedTicks: 12, pendingTicks: 24 })
			const forfeited = step(settling, 1, { eligible: false, ...event })
			expect(forfeited).toMatchObject({ banked: 20, pending: 0, bestSlide: 20, multiplier: 1, bankedTicks: 12, pendingTicks: 0 })
			expect(step(forfeited, 12, { corner: 3 })).toMatchObject({ banked: 20, pending: 20, multiplier: 1 })
		},
	)

	it('cannot bank a slide by switching corners immediately before leaving the course', () => {
		const slide = step(initialDriftScore(), 60)
		const transitioning = step(slide, 1, { corner: -2 })
		expect(step(transitioning, 1, { outOfBounds: true })).toMatchObject({ banked: 0, pending: 0 })
	})

	it('banks a qualified finish tick in bounds and freezes the result', () => {
		const beforeQualification = step(initialDriftScore(), 11)
		const result = step(beforeQualification, 1, { finished: true })
		expect(result).toMatchObject({ banked: 20, pending: 0, bestSlide: 20, bankedTicks: 12, pendingTicks: 0 })
		expect(step(result, 60, { corner: -2 })).toBe(result)
		expect(step(initialDriftScore(), 1, { finished: true }).banked).toBe(0)
	})

	it('banks during settlement at a legal finish and gives boundary loss priority', () => {
		const settling = settle(step(initialDriftScore(), 60), 8)
		expect(step(settling, 1, { eligible: false, finished: true }).banked).toBe(100)
		expect(step(settling, 1, { outOfBounds: true, finished: true }).banked).toBe(0)
	})
})

it('uses distinct bend IDs across laps to choose the skill challenge', () => {
  expect(driftSkillGoal({ bendCount: 0, laps: 1 })).toBe('finish')
  expect(driftSkillGoal({ bendCount: 2, laps: 1 })).toBe('finish')
  expect(driftSkillGoal({ bendCount: 2, laps: 2 })).toBe('combo')
  expect(driftSkillGoal({ bendCount: 3, laps: 1 })).toBe('combo')
})

it('counts only a banked 2×, even if the third corner qualifies on the last tick', () => {
  const linked = step(step(initialDriftScore(), 12), 12, { corner: -2 })
  const poised = step(linked, 11, { corner: 3 })
  const combo = step(poised, 1, { corner: 3 })
  expect(combo.multiplier).toBe(2)
  expect(bankedDriftSkill('combo', poised, combo)).toBe(false)
  expect(bankedDriftSkill('combo', combo, step(combo, 1, { outOfBounds: true }))).toBe(false)
  expect(bankedDriftSkill('combo', combo, step(combo, 1, { recovered: true }))).toBe(false)
  expect(bankedDriftSkill('combo', combo, step(combo, 1, { eligible: false, finished: true }))).toBe(true)
  expect(bankedDriftSkill('combo', poised, step(poised, 1, { corner: 3, finished: true }))).toBe(true)
})

it('requires a scoring tick on the line, even if the finish banks an earlier slide', () => {
  const sliding = step(initialDriftScore(), 20)
  expect(bankedDriftSkill('finish', sliding, step(sliding, 1, { finished: true }))).toBe(true)
  expect(bankedDriftSkill('finish', sliding, step(sliding, 1, { finished: true, eligible: false }))).toBe(false)
})
