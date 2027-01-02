const TICKS_PER_SECOND = 60
const POINTS_PER_SECOND = 100
const MINIMUM_SLIDE_TICKS = 12
const SETTLE_TICKS = 9
const LINK_WINDOW_TICKS = 75
const EXPIRED_LINK_TICKS = LINK_WINDOW_TICKS + 1
const BASE_MULTIPLIER_WEIGHT = 2
const MAX_MULTIPLIER_WEIGHT = 6

export const DRIFT_FEEDBACK_TIMING = { qualification: MINIMUM_SLIDE_TICKS, link: LINK_WINDOW_TICKS } as const

export interface DriftScoreTick {
	readonly eligible: boolean
	/** Signed bend ID unique to its lap. Zero denotes a straight. */
	readonly corner: number
	readonly outOfBounds: boolean
	readonly recovered: boolean
	readonly finished: boolean
}

export interface DriftScore {
	readonly banked: number
	readonly pending: number
	readonly multiplier: number
	readonly bestSlide: number
	/** Eligible scoring ticks from completed, banked slides. */
	readonly bankedTicks: number
	/** Eligible scoring ticks credited to the current slide, including qualification's retroactive ticks. */
	readonly pendingTicks: number
	readonly bankedWeight: number
	readonly pendingWeight: number
	/** Peak earned by this slide, even if the link expires before settlement. */
	readonly pendingMultiplier: number
	readonly pendingCorner: number
	readonly runCorner: number
	readonly runTicks: number
	readonly ineligibleTicks: number
	readonly ticksSinceScore: number
	readonly linkedCorners: readonly number[]
	readonly finished: boolean
}

const EMPTY_SCORE: DriftScore = {
	banked: 0,
	pending: 0,
	multiplier: 1,
	bestSlide: 0,
	bankedTicks: 0,
	pendingTicks: 0,
	bankedWeight: 0,
	pendingWeight: 0,
	pendingMultiplier: 1,
	pendingCorner: 0,
	runCorner: 0,
	runTicks: 0,
	ineligibleTicks: SETTLE_TICKS,
	ticksSinceScore: EXPIRED_LINK_TICKS,
	linkedCorners: [],
	finished: false,
}

export function initialDriftScore(): DriftScore {
	return { ...EMPTY_SCORE }
}

function wholePoints(weight: number): number {
	return Math.floor((weight * POINTS_PER_SECOND) / (TICKS_PER_SECOND * BASE_MULTIPLIER_WEIGHT))
}

// A swept finish can credit the full final physics tick.
export function maxBankedDriftPoints(seconds: number): number {
	return wholePoints(Math.ceil(seconds * TICKS_PER_SECOND) * MAX_MULTIPLIER_WEIGHT)
}

function bankSlide(score: DriftScore): DriftScore {
	if (score.pendingWeight === 0) return score
	const bankedWeight = score.bankedWeight + score.pendingWeight
	return {
		...score,
		banked: wholePoints(bankedWeight),
		bestSlide: Math.max(score.bestSlide, wholePoints(score.pendingWeight)),
		bankedTicks: score.bankedTicks + score.pendingTicks,
		pendingTicks: 0,
		bankedWeight,
		pending: 0,
		pendingWeight: 0,
		pendingMultiplier: 1,
		pendingCorner: 0,
	}
}

function resetChain(score: DriftScore): DriftScore {
	if (score.linkedCorners.length === 0) return score
	return { ...score, multiplier: 1, linkedCorners: [] }
}

function creditSlide(score: DriftScore, corner: number): DriftScore {
	const current = corner !== 0 && corner !== score.pendingCorner ? bankSlide(score) : score
	const previousWeight = current.multiplier * BASE_MULTIPLIER_WEIGHT
	const trackCorner =
		corner !== 0 &&
		previousWeight < MAX_MULTIPLIER_WEIGHT &&
		!current.linkedCorners.includes(corner)
	const multiplierWeight =
		trackCorner && current.linkedCorners.length > 0 ? previousWeight + 1 : previousWeight
	const creditedTicks = current.runTicks === MINIMUM_SLIDE_TICKS ? MINIMUM_SLIDE_TICKS : 1
	const pendingWeight = current.pendingWeight + creditedTicks * multiplierWeight
	const multiplier = multiplierWeight / BASE_MULTIPLIER_WEIGHT
	return {
		...current,
		pending: wholePoints(current.bankedWeight + pendingWeight) - current.banked,
		pendingWeight,
		pendingTicks: current.pendingTicks + creditedTicks,
		pendingCorner: corner || current.pendingCorner,
		multiplier,
		pendingMultiplier: Math.max(current.pendingMultiplier, multiplier),
		linkedCorners: trackCorner ? [...current.linkedCorners, corner] : current.linkedCorners,
		ticksSinceScore: 0,
	}
}

function scoreEligibleTick(score: DriftScore, corner: number): DriftScore {
	// A straight can continue the active slide without becoming a new bend.
	const runCorner = corner || score.pendingCorner
	const runTicks = runCorner === score.runCorner ? score.runTicks + 1 : 1
	const ticksSinceScore = score.ticksSinceScore + 1
	const ticksAtRunStart = ticksSinceScore - runTicks + 1
	const current = ticksAtRunStart > LINK_WINDOW_TICKS ? resetChain(score) : score
	const next = { ...current, runCorner, runTicks, ineligibleTicks: 0, ticksSinceScore }
	return runTicks >= MINIMUM_SLIDE_TICKS ? creditSlide(next, corner) : next
}

function scoreIneligibleTick(score: DriftScore): DriftScore {
	const ineligibleTicks = Math.min(score.ineligibleTicks + 1, SETTLE_TICKS)
	const ticksSinceScore = Math.min(score.ticksSinceScore + 1, EXPIRED_LINK_TICKS)
	if (ineligibleTicks === score.ineligibleTicks && ticksSinceScore === score.ticksSinceScore) {
		return score
	}
	const next = { ...score, runTicks: 0, ineligibleTicks, ticksSinceScore }
	const settled = ineligibleTicks === SETTLE_TICKS ? bankSlide(next) : next
	return ticksSinceScore >= LINK_WINDOW_TICKS ? resetChain(settled) : settled
}

export function advanceDriftScore(score: DriftScore, input: DriftScoreTick): DriftScore {
	if (score.finished) return score
	if (input.outOfBounds || input.recovered) {
		return {
			...EMPTY_SCORE,
			banked: score.banked,
			bankedTicks: score.bankedTicks,
			bankedWeight: score.bankedWeight,
			bestSlide: score.bestSlide,
			finished: input.finished,
		}
	}
	const next = input.eligible ? scoreEligibleTick(score, input.corner) : scoreIneligibleTick(score)
	return input.finished ? { ...bankSlide(next), finished: true } : next
}
