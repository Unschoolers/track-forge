import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { createDriftBuild, DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import { nearbyDriftGridPosition } from '@/domain/race/driftCourse'
import {
	type DriftRun,
	recoverDriftRun,
	startDriftRun,
	stepDriftRun,
} from '@/domain/race/driftRun'
import {
	advanceRaceEffects,
	createRaceEffectsState,
} from '@/domain/race/effects'
import {
	RACE_TICK_SECONDS,
	type RaceStep,
	type RaceStepResult,
} from '@/domain/race/raceEngine'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import type { RandomSource } from '@/domain/race/randomSource'
import { buildRaceCameraHints } from '@/domain/race/trackContext'

interface DriftProjectionOptions {
	readonly previousCamera?: RaceState['cameraHints'] | null | undefined
	readonly effects?: RaceState['effects'] | undefined
	readonly deltaSeconds?: number | undefined
	readonly random?: RandomSource | undefined
}

export interface DriftTrialInputCapture {
	reset(): void
	recover(): void
	tick(input: Parameters<RaceStep>[1], status: DriftRun['status']): void
}

function stepDriftWithinDeadline(
	run: DriftRun,
	input: Parameters<RaceStep>[1],
	secondsLeft: number,
): DriftRun {
	if (secondsLeft > RACE_TICK_SECONDS) return stepDriftRun(run, input)
	// Give the existing swept finish check the fraction still available on the shared clock.
	const limitTicks = Math.min(
		run.limitTicks,
		run.ticks + Math.max(0, secondsLeft) / RACE_TICK_SECONDS,
	)
	const next = stepDriftRun({ ...run, limitTicks }, input)
	return next.status === 'dnf'
		? { ...run, status: next.status, score: next.score }
		: { ...next, limitTicks: run.limitTicks }
}

export class DriftTrial {
	private run: DriftRun | undefined
	private readonly build: DriftBuild

	readonly step: RaceStep = (state, input, _deltaSeconds, random) =>
		this.advance(state, input, random)

	constructor(
		readonly timeLimitSeconds: number,
		build = DEFAULT_DRIFT_BUILD,
		private readonly autoAccelerate = false,
		private readonly capture?: DriftTrialInputCapture,
	) {
		this.build = build === DEFAULT_DRIFT_BUILD ? build : createDriftBuild(build)
	}

	initialize(state: RaceState, nearbyGrid?: readonly number[]): RaceState {
		const player = state.vehicles.find((vehicle) => vehicle.player)
		if (!player) throw new Error('Drift trial requires a player vehicle')
		const run = startDriftRun(
			state.path,
			player.car,
			state.totalLaps,
			this.timeLimitSeconds,
			{ reversed: state.reversed, build: this.build },
		)
		// Only the launch uses the assigned pad. Recovery still targets the gate center.
		this.run = nearbyGrid
			? { ...run, driver: { ...run.driver, ...nearbyDriftGridPosition(run.course, nearbyGrid) } }
			: run
		this.capture?.reset()
		return this.project(state, this.run, state.elapsed)
	}

	recover(state: RaceState): RaceState {
		const run = recoverDriftRun(this.read())
		this.run = run
		this.capture?.recover()
		const recovered = this.project(state, run, state.elapsed, {
			previousCamera: null,
			effects: createRaceEffectsState(),
		})
		return { ...recovered, cameraHints: { ...recovered.cameraHints, shake: 0 } }
	}

	read(): DriftRun {
		if (!this.run) throw new Error('Drift trial has not been initialized')
		return this.run
	}

	stepToDeadline(
		state: RaceState,
		input: Parameters<RaceStep>[1],
		random: RandomSource,
		secondsLeft: number,
	): RaceStepResult {
		return this.advance(state, input, random, secondsLeft)
	}

	private advance(
		state: RaceState,
		input: Parameters<RaceStep>[1],
		random: RandomSource,
		secondsLeft?: number,
	): RaceStepResult {
		if (state.phase !== 'running') return { state, events: [] }
		const previous = this.read()
		// Sample speed and tire slip on each physics tick, including frame catch-up.
		const controls = this.autoAccelerate ? applyDriftAutoThrottle(previous, input) : input
		const run =
			secondsLeft === undefined
				? stepDriftRun(previous, controls)
				: stepDriftWithinDeadline(previous, controls, secondsLeft)
		this.run = run
		if (secondsLeft !== undefined && run.ticks === previous.ticks)
			return { state: this.project(state, run, state.elapsed), events: [] }
		this.capture?.tick(controls, run.status)
		const elapsed =
			state.elapsed +
			(run.status === 'finished'
				? (run.progress.finishFraction ?? 1) * RACE_TICK_SECONDS
				: RACE_TICK_SECONDS)
		const projected = this.project(state, run, elapsed, {
			deltaSeconds: RACE_TICK_SECONDS,
			random,
		})
		const events =
			run.status === 'finished' && previous.status === 'driving'
				? [{ type: 'race-finished' as const, reason: 'finished' as const }]
				: []
		return { state: projected, events }
	}

	private project(
		state: RaceState,
		run: DriftRun,
		elapsed: number,
		{
			previousCamera = state.cameraHints,
			effects = state.effects,
			deltaSeconds = 0,
			random,
		}: DriftProjectionOptions = {},
	): RaceState {
		const vehicle = projectVehicle(run, state, elapsed)
		const cameraHints = buildRaceCameraHints(
			state.path,
			vehicle,
			state.reversed,
			previousCamera ?? undefined,
			deltaSeconds,
		)
		const nextEffects = random
			? advanceRaceEffects(effects, [vehicle], [], deltaSeconds, {
					random,
					tick: state.tick,
					isRaised: () => false,
				})
			: effects
		return {
			...state,
			vehicles: [vehicle],
			elapsed,
			phase: run.status === 'driving' ? state.phase : 'finished',
			tick: deltaSeconds > 0 ? state.tick + 1 : state.tick,
			cameraHints,
			effects: nextEffects,
		}
	}
}

function projectVehicle(
	run: DriftRun,
	state: RaceState,
	elapsed: number,
): RaceVehicle {
	const segmentCount = run.course.segments.length
	const cursorIndex = Math.round(run.progress.cursor)
	const travelIndex =
		segmentCount > 0
			? ((cursorIndex % segmentCount) + segmentCount) % segmentCount
			: 0
	const pathIndex = state.reversed
		? state.path.closed
			? (segmentCount - travelIndex) % segmentCount
			: Math.max(0, segmentCount - 1 - travelIndex)
		: travelIndex
	const finishedAt = run.status === 'finished' ? elapsed : null
	return {
		...run.driver,
		pathIndex,
		pathDistance: run.progress.routeDistance,
		lap: run.progress.lap - 1,
		nextSector: run.progress.gate + 1,
		finishedAt,
		gridApproach: false,
		currentSurface: 'street',
		onCurb: false,
	}
}
