import type { RandomSource } from '@/application/ports/random'
import {
	CAR_IDS,
	DIFFICULTY_IDS,
	type CarId,
	type DifficultyId,
} from '@/domain/model'
import { createAiDriverState } from '@/domain/race/ai/aiState'
import { stepAiVehicle, type AiDecisionTelemetry } from '@/domain/race/ai/aiDriver'
import { createRace } from '@/domain/race/raceFactory'
import { validNearbyGridPositions } from '@/domain/race/startGrid'
import { stepRace, type RaceStepResult } from '@/domain/race/raceEngine'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import type { PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { authoredCheckpointsForPath } from './scenarios'
import * as drivingProfiles from '@/domain/race/ai/aiCarDrivingProfiles'
import type { CarDrivingProfile } from '@/domain/race/ai/aiCarDrivingProfiles'
import { validatePassingPolicy, type CarPassingPolicy } from '@/domain/race/ai/aiCarPassingPolicies'
import {
	LaneMonitor,
	sampleLaneVehicle,
	type LaneIssue,
	type LaneSample,
	type VehicleMetrics,
} from './monitor'

// Matched CI copies this harness onto the base revision, including revisions
// that only export engine defaults. Always measure the checked-out profiles.
export const labHardProfiles = drivingProfiles.hardRivalProfiles?.() ?? drivingProfiles.CAR_DRIVING_PROFILES

export interface LaneRunOptions {
	/** Solo experimental player physics, with automated steering/pedal input. */
	readonly playerPhysics?: PlayerPhysicsOverride
	/** Optional offline observer of authoritative 60 Hz ticks; never modifies race state. */
	readonly observeStep?: (previous: RaceState, result: RaceStepResult) => void
	/** Optional 10 Hz trace of decisions made by the real AI controller. */
	readonly captureAiDecisions?: boolean
	readonly path: RoadPath
	readonly trackName: string
	readonly seed: number
	readonly difficulty: DifficultyId
	readonly reversed: boolean
	readonly startRatio?: number
	/** Match exported race starting slots for reproducible traffic diagnostics. */
	readonly gridPositions?: readonly number[]
	/** Simulation-only, race-local AI driving profiles (no shared mutation). */
	readonly aiProfileOverrides?: Readonly<Partial<Record<CarId, CarDrivingProfile>>>
	/** A pass policy changes only the named car, never the other simulated cars. */
	readonly aiPassingPolicyOverrides?: Readonly<Partial<Record<CarId, CarPassingPolicy>>>
	/** Offline control for a matched legacy-versus-compact AI traffic study. */
	readonly aiAiTrafficMode?: 'legacy' | 'compact'
	/** Required in duel mode; the second AI has this physical chassis. */
	readonly duelOpponentCar?: CarId
	/** Duel-only: physical opponent drives its own AI at this pace multiplier. */
	readonly duelOpponentSpeedLimit?: number
	readonly seconds: number
	readonly laps: number
	readonly mode: 'solo' | 'duel' | 'traffic'
	readonly car: CarId
}
export interface LaneRun {
	readonly trackName: string
	readonly seed: number
	readonly difficulty: DifficultyId
	readonly reversed: boolean
	readonly startRatio: number
	readonly seconds: number
	readonly laps: number
	readonly mode: 'solo' | 'duel' | 'traffic'
	readonly car: CarId
	readonly steps: number
	readonly simulatedSeconds: number
	readonly stoppedReason: 'finished' | 'timeout' | 'invalid-state'
	readonly road: readonly {
		x: number
		y: number
		sectionId: string
		structure: string
	}[]
	readonly vehicles: readonly VehicleMetrics[]
	readonly samples: readonly LaneSample[]
	readonly aiDecisions?: readonly (AiDecisionTelemetry & { readonly vehicleId: string; readonly time: number })[]
	readonly issues: readonly LaneIssue[]
}

/** Mulberry32: seeded per run, including all random consumption by race effects. */
function seededRandom(seed: number): RandomSource {
	let state = seed >>> 0
	return {
		next: () => {
			state = (state + 0x6d2b79f5) | 0
			let value = Math.imul(state ^ (state >>> 15), 1 | state)
			value ^= value + Math.imul(value ^ (value >>> 7), 61 | value)
			return ((value ^ (value >>> 14)) >>> 0) / 4294967296
		},
	}
}

function validateLanePath(path: RoadPath): void {
	const valid = path.closed && path.points.length >= 4 && Number.isFinite(path.totalLength) &&
		path.totalLength > 0 && path.points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))
	if (!valid) throw new Error('Lane checker requires a finite closed road path')
}

function integerBetween(value: number, min: number, max: number): boolean {
	return Number.isInteger(value) && value >= min && value <= max
}

function validateLaneOptions(options: LaneRunOptions): void {
	validateLanePath(options.path)
	const validRun = Number.isFinite(options.seconds) && options.seconds > 0 && options.seconds <= 600 &&
		integerBetween(options.laps, 1, 10) &&
		integerBetween(options.seed, 0, 0xffff_ffff) &&
		CAR_IDS.includes(options.car) && DIFFICULTY_IDS.includes(options.difficulty) &&
		['solo', 'duel', 'traffic'].includes(options.mode)
	if (!validRun || (options.playerPhysics !== undefined && options.mode !== 'solo'))
		throw new Error('Invalid lane simulation options')
	validateModeOptions(options)
	if (options.startRatio !== undefined &&
		(!Number.isFinite(options.startRatio) || options.startRatio < 0 || options.startRatio >= 1))
		throw new Error('Invalid lane simulation options')
	if (options.gridPositions !== undefined && !validNearbyGridPositions(options.gridPositions))
		throw new Error('Invalid lane simulation options')
	for (const policy of Object.values(options.aiPassingPolicyOverrides ?? {})) {
		if (policy) validatePassingPolicy(policy)
	}
}

function validateModeOptions(options: LaneRunOptions): void {
	const invalidDuel = options.mode === 'duel' &&
		(options.duelOpponentCar === undefined || !CAR_IDS.includes(options.duelOpponentCar))
	const unexpectedOpponent = options.mode !== 'duel' && options.duelOpponentCar !== undefined
	const invalidTrafficMode = options.aiAiTrafficMode !== undefined &&
		!['legacy', 'compact'].includes(options.aiAiTrafficMode)
	const invalidSpeedLimit = options.duelOpponentSpeedLimit !== undefined &&
		(options.mode !== 'duel' || !Number.isFinite(options.duelOpponentSpeedLimit) ||
		options.duelOpponentSpeedLimit < 100 || options.duelOpponentSpeedLimit > 350)
	if (invalidDuel || unexpectedOpponent || invalidTrafficMode || invalidSpeedLimit)
		throw new Error('Invalid lane simulation options')
}

function laneDrivingProfiles(options: LaneRunOptions) {
	const defaults = options.difficulty === 'hard' ? labHardProfiles : undefined
	const profiles = options.aiProfileOverrides ? { ...defaults, ...options.aiProfileOverrides } : defaults
	return profiles ? { aiProfileOverrides: profiles } : {}
}

function createLaneRace(options: LaneRunOptions): RaceState {
	const created = createRace({
		path: options.path,
		recoveryCheckpoints: authoredCheckpointsForPath(options.path),
		playerCar: options.car,
		...(options.playerPhysics ? { playerPhysics: options.playerPhysics } : {}),
		difficulty: options.difficulty, laps: options.laps, reversed: options.reversed,
		startRatio: options.startRatio ?? 0,
		gridPositions: options.gridPositions ?? (options.mode === 'duel' ? [2, 0, 1, 3] : undefined),
	})
	const duelOpponentId = created.vehicles[1]?.id
	if (options.mode === 'duel' && !duelOpponentId) throw new Error('Duel opponent missing from race grid')
	const duelSpeedLimits = createDuelSpeedLimits(options.duelOpponentSpeedLimit, duelOpponentId)
	return {
		...created,
		...(duelSpeedLimits ? { aiVehicleSpeedLimits: duelSpeedLimits } : {}),
		...laneDrivingProfiles(options),
		...(options.aiPassingPolicyOverrides ? { aiPassingPolicyOverrides: options.aiPassingPolicyOverrides } : {}),
		...(options.aiAiTrafficMode ? { aiAiTrafficMode: options.aiAiTrafficMode } : {}),
		phase: 'running', countdown: 0,
		vehicles: created.vehicles
			.filter((_, index) => options.mode === 'traffic' || index === 0 ||
				(options.mode === 'duel' && index === 1))
			.map((vehicle, index) => ({
				...vehicle,
				...(options.mode === 'duel' && index === 1 ? { car: options.duelOpponentCar ?? vehicle.car } : {}),
				player: !!options.playerPhysics && index === 0,
				ai: options.playerPhysics ? null : vehicle.ai ?? createAiDriverState(0),
			})),
	}
}

function createDuelSpeedLimits(speedLimit: number | undefined, opponentId: string | undefined): Readonly<Record<string, number>> | undefined {
	if (speedLimit === undefined) return undefined
	if (!opponentId) throw new Error('Duel speed limit requires a rival')
	return { [opponentId]: speedLimit }
}

function createPlayerInput(
	options: LaneRunOptions,
	race: RaceState,
	random: RandomSource,
	control: DriverInput,
	pilot: ReturnType<typeof createAiDriverState>,
): { input: DriverInput; pilot: ReturnType<typeof createAiDriverState> } {
	if (!options.playerPhysics) return { input: control, pilot }
	const vehicle = race.vehicles[0]
	if (!vehicle?.player) throw new Error('Missing calibration player')
	let planned = false
	stepAiVehicle(
	  { ...vehicle, ai: pilot },
	  options.path,
	  { ahead: null, nearby: [] },
	  options.difficulty,
	  { deltaSeconds: 1 / 60, random, reversed: race.reversed, hardProfileOverride: options.aiProfileOverrides?.[vehicle.car], aiAiTrafficMode: 'compact', resolvedContext: raceVehicleContext(race, vehicle), playerPlan: {
			physics: options.playerPhysics,
			receive: (nextControl, nextPilot) => { control = nextControl; pilot = nextPilot; planned = true },
		} },
	)
	if (!planned) throw new Error('Calibration controller did not produce inputs')
	return { input: control, pilot }
}

function hasInvalidState(monitor: LaneMonitor): boolean {
	return monitor.issues.at(-1)?.code === 'invalid-state' ||
		monitor.issues.some(issue => issue.code === 'invalid-state')
}

function isFinalStep(race: RaceState, steps: number, maxSteps: number, invalid: boolean): boolean {
	return invalid || steps === maxSteps || race.vehicles.every(vehicle => vehicle.finishedAt !== null)
}

function simulateLaneRace(options: LaneRunOptions, initialRace: RaceState): {
	race: RaceState
	steps: number
	monitor: LaneMonitor
	samples: LaneSample[]
	aiDecisions: (AiDecisionTelemetry & { vehicleId: string; time: number })[]
	invalid: boolean
} {
	const monitor = new LaneMonitor(initialRace)
	const random = seededRandom(options.seed)
	const samples = initialRace.vehicles.map(vehicle => sampleLaneVehicle(initialRace, vehicle))
	const aiDecisions: (AiDecisionTelemetry & { vehicleId: string; time: number })[] = []
	const maxSteps = Math.ceil(options.seconds * 60)
	let race = initialRace
	let steps = 0
	let invalid = false
	let pilot = createAiDriverState(0)
	const observeAiDecision = createDecisionObserver(options, aiDecisions, () => race, () => steps)
	while (steps < maxSteps && race.vehicles.some(vehicle => vehicle.finishedAt === null)) {
		const driven = createPlayerInput(options, race, random,
			{ steering: 0, throttle: 0, braking: false }, pilot)
		pilot = driven.pilot
		const result = stepRace(race, driven.input, 1 / 60, random, observeAiDecision)
		options.observeStep?.(race, result)
		monitor.observe(race, result, 1 / 60)
		race = result.state
		steps++
		invalid = hasInvalidState(monitor)
		if (steps % 6 === 0 || isFinalStep(race, steps, maxSteps, invalid)) samples.push(...monitor.samples)
		if (invalid) break
	}
	return { race, steps, monitor, samples, aiDecisions, invalid }
}

function createDecisionObserver(
	options: LaneRunOptions,
	decisions: (AiDecisionTelemetry & { vehicleId: string; time: number })[],
	race: () => RaceState,
	steps: () => number,
): ((vehicleId: string, decision: AiDecisionTelemetry) => void) | undefined {
	if (!options.captureAiDecisions) return undefined
	return (vehicleId, decision) => {
		if (steps() % 6 === 0) decisions.push({ vehicleId, time: race().elapsed, ...decision })
	}
}

function createLaneRun(options: LaneRunOptions, simulation: ReturnType<typeof simulateLaneRace>): LaneRun {
	const { race, steps, monitor, samples, aiDecisions, invalid } = simulation
	const finished = race.vehicles.every(vehicle => vehicle.finishedAt !== null)
	if (!finished && !invalid) monitor.timeout(race)
	return {
		trackName: options.trackName, seed: options.seed, difficulty: options.difficulty,
		reversed: options.reversed, startRatio: options.startRatio ?? 0,
		seconds: options.seconds, laps: options.laps, mode: options.mode, car: options.car,
		steps, simulatedSeconds: race.elapsed,
		stoppedReason: invalid ? 'invalid-state' : finished ? 'finished' : 'timeout',
		road: options.path.points.map(({ x, y, sectionId, structure }) => ({ x, y, sectionId, structure })),
		vehicles: monitor.metrics(), samples,
		...(options.captureAiDecisions ? { aiDecisions } : {}),
		issues: monitor.issues,
	}
}

export function runLaneCheck(options: LaneRunOptions): LaneRun {
	validateLaneOptions(options)
	const race = createLaneRace(options)
	return createLaneRun(options, simulateLaneRace(options, race))
}
