export interface DriftBoostRules {
	readonly enabled: true
	readonly revision: 'drift-boost-v1.1'
	readonly referenceSpeed: 200
	readonly secondsToFull: 1
	readonly minimumSpeed: 90
	readonly minimumSlipAngleDegrees: 12
	readonly maximumSlipAngleDegrees: 45
	readonly minimumDriftSeconds: 0.2
	readonly boostDurationSeconds: 1
	readonly initialSpeedMultiplier: 2
	readonly speedCeilingMultiplier: 2
	readonly accelerationMultiplier: 2
	readonly returnSeconds: 0.4
}

export const DRIFT_BOOST_V1_RULES: DriftBoostRules = Object.freeze({
	enabled: true,
	revision: 'drift-boost-v1.1',
	referenceSpeed: 200,
	secondsToFull: 1,
	minimumSpeed: 90,
	minimumSlipAngleDegrees: 12,
	maximumSlipAngleDegrees: 45,
	minimumDriftSeconds: 0.2,
	boostDurationSeconds: 1,
	initialSpeedMultiplier: 2,
	speedCeilingMultiplier: 2,
	accelerationMultiplier: 2,
	returnSeconds: 0.4,
})

export type DriftBoostPhase = 'charging' | 'ready' | 'active' | 'returning'

export interface DriftBoostSnapshot {
	readonly charge: number
	readonly phase: DriftBoostPhase
	/** Fixed simulation ticks still to apply in the current active or returning phase. */
	readonly remainingTicks: number
	/** Internal continuity timer, in seconds; UI consumers can ignore it. */
	readonly continuousDriftSeconds?: number
}

export interface DriftBoostSample {
	readonly angle: number
	readonly vx: number
	readonly vy: number
	readonly onRoad: boolean
	readonly grounded: boolean
	readonly collision: boolean
	readonly recovering: boolean
	readonly braking: boolean
}

export interface DriftBoostStep {
	readonly snapshot: DriftBoostSnapshot
	readonly activated: boolean
}

const FIXED_STEP_SECONDS = 1 / 60

function returnDurationTicks(rules: DriftBoostRules): number {
	return Math.ceil(rules.returnSeconds / FIXED_STEP_SECONDS)
}

export function driftBoostSpeedCeiling(rules: DriftBoostRules, snapshot: DriftBoostSnapshot): number {
	if (snapshot.phase === 'active') return rules.speedCeilingMultiplier
	if (snapshot.phase === 'returning') {
		return 1 + (rules.speedCeilingMultiplier - 1) * snapshot.remainingTicks / returnDurationTicks(rules)
	}
	return 1
}

export function initialDriftBoostSnapshot(): DriftBoostSnapshot {
	return {
		charge: 0,
		phase: 'charging',
		remainingTicks: 0,
		continuousDriftSeconds: 0,
	}
}

function clampedDt(dt: number): number {
	return Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.25)) : 0
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value))
}

export function qualifies(sample: DriftBoostSample, rules: Pick<DriftBoostRules, 'minimumSpeed' | 'minimumSlipAngleDegrees' | 'maximumSlipAngleDegrees'>): boolean {
	if (
		!sample.onRoad ||
		!sample.grounded ||
		sample.collision ||
		sample.recovering
	)
		return false
	if (![sample.angle, sample.vx, sample.vy].every(Number.isFinite)) return false
	const headingX = Math.cos(sample.angle)
	const headingY = Math.sin(sample.angle)
	const longitudinalSpeed = sample.vx * headingX + sample.vy * headingY
	const lateralSpeed = -sample.vx * headingY + sample.vy * headingX
	if (longitudinalSpeed < rules.minimumSpeed) return false
	const slipDegrees =
		(Math.abs(Math.atan2(lateralSpeed, longitudinalSpeed)) * 180) / Math.PI
	return (
		slipDegrees >= rules.minimumSlipAngleDegrees &&
		slipDegrees <= rules.maximumSlipAngleDegrees
	)
}

function boostInterrupted(sample: DriftBoostSample): boolean {
	return sample.braking || sample.recovering
}

export function advanceDriftBoost(
	previous: DriftBoostSnapshot | undefined,
	rules: DriftBoostRules | undefined,
	sample: DriftBoostSample,
	deltaSeconds: number,
	activationRequested = false,
): DriftBoostStep {
	const current = previous ?? initialDriftBoostSnapshot()
	if (!rules?.enabled)
		return { snapshot: initialDriftBoostSnapshot(), activated: false }
	const dt = clampedDt(deltaSeconds)
	if (current.phase === 'active') return advanceActiveBoost(current, rules, sample)
	if (current.phase === 'returning') return advanceReturningBoost(current)

	const canCharge = qualifies(sample, rules)
	const previousDriftSeconds = current.continuousDriftSeconds ?? 0
	const continuousDriftSeconds = canCharge ? previousDriftSeconds + dt : 0
	const chargeSeconds = canCharge ? Math.max(0, continuousDriftSeconds -
		Math.max(previousDriftSeconds, rules.minimumDriftSeconds)) : 0
	const charge =
		chargeSeconds > 0
			? clamp(
					current.charge +
						((chargeSeconds / rules.secondsToFull) *
							Math.hypot(sample.vx, sample.vy)) /
							rules.referenceSpeed,
					0,
					1,
				)
			: current.charge
	const phase = charge >= 1 ? 'ready' : 'charging'
	if (
		activationRequested &&
		phase === 'ready' &&
		!boostInterrupted(sample)
	) {
		const activeTicks = Math.max(
			1,
			Math.ceil(rules.boostDurationSeconds / FIXED_STEP_SECONDS) - 1,
		)
		return {
			snapshot: {
				charge: 0,
				phase: 'active',
				remainingTicks: activeTicks,
				continuousDriftSeconds: 0,
			},
			activated: true,
		}
	}
	return {
		snapshot: { charge, phase, remainingTicks: 0, continuousDriftSeconds },
		activated: false,
	}
}

function advanceActiveBoost(current: DriftBoostSnapshot, rules: DriftBoostRules, sample: DriftBoostSample): DriftBoostStep {
	if (current.remainingTicks > 0 && !boostInterrupted(sample)) {
		return {
			snapshot: { ...current, remainingTicks: current.remainingTicks - 1 },
			activated: false,
		}
	}
	return {
		snapshot: { ...current, phase: 'returning', remainingTicks: returnDurationTicks(rules) - 1 },
		activated: false,
	}
}

function advanceReturningBoost(current: DriftBoostSnapshot): DriftBoostStep {
	if (current.remainingTicks <= 0) {
		return {
			snapshot: {
				...current,
				phase: current.charge >= 1 ? 'ready' : 'charging',
				remainingTicks: 0,
			},
			activated: false,
		}
	}
	return {
		snapshot: { ...current, remainingTicks: current.remainingTicks - 1 },
		activated: false,
	}
}
