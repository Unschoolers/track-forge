import { describe, expect, it } from 'vitest'
import { sprint, road } from '@/domain/race/driftLayouts'
import { DriftTrial } from '@/domain/race/driftTrial'
import { createRaceEffectsState } from '@/domain/race/effects'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import { buildRoadPath } from '@/domain/track/pathBuilder'

const quiet: DriverInput = { steering: 0, throttle: 0, braking: false }
const random = { next: () => 0.5 }
const sBendPath = road(sprint)
const timeoutPath = buildRoadPath(
	[
		{ x: 0, y: 0, surface: 'street' },
		{ x: 960, y: 0, surface: 'street' },
	],
	{ cellSize: 32, cells: [] },
	Number.POSITIVE_INFINITY,
	'point-to-point',
)
const sBendSeconds = sprint.seconds
const sBendSegments: readonly (readonly [
	ticks: number,
	steering: number,
	brakingTicks: number,
])[] = [
	[90, 0, 0],
	[52, -1, 6],
	[18, 0, 0],
	[93, 1, 6],
	[44, 0, 0],
	[211, -1, 6],
	[90, 0, 0],
]

function createState(path = sBendPath, laps = 1): RaceState {
	return createRace({ path, playerCar: 'blue', difficulty: 'normal', laps })
}

function runningState(trial: DriftTrial, initial = createState()): RaceState {
	return { ...trial.initialize(initial), phase: 'running', countdown: 0 }
}

function advance(
	trial: DriftTrial,
	state: RaceState,
	input: DriverInput,
): ReturnType<DriftTrial['step']> {
	return trial.step(state, input, RACE_TICK_SECONDS, random)
}

function replaySBend(trial: DriftTrial): {
	state: RaceState
	finishEvents: number
} {
	let state = runningState(trial)
	let finishEvents = 0
	for (const [ticks, steering, brakingTicks] of sBendSegments) {
		for (let tick = 0; tick < ticks; tick++) {
			const result = advance(trial, state, {
				steering,
				throttle: 1,
				braking: tick < brakingTicks,
			})
			state = result.state
			finishEvents += Number(
				result.events.some((event) => event.type === 'race-finished'),
			)
			if (state.phase === 'finished') return { state, finishEvents }
		}
	}
	return { state, finishEvents }
}

describe('drift trial race step adapter', () => {
	it('projects a single player through the production S-bend finish and preserves swept finish time', () => {
		const trial = new DriftTrial(sBendSeconds)
		const initial = createState()
		const countdown = trial.initialize(initial)
		expect(countdown.phase).toBe(initial.phase)
		expect(countdown.countdown).toBe(initial.countdown)
		expect(countdown.vehicles).toHaveLength(1)

		const { state, finishEvents } = replaySBend(trial)
		const run = trial.read()
		expect(run).toMatchObject({
			status: 'finished',
			ticks: 576,
			progress: { gate: 4 },
			score: { multiplier: 2, banked: 858, pending: 0 },
		})
		const finishFraction = run.progress.finishFraction
		if (finishFraction === undefined)
			throw new Error('Missing swept finish fraction')
		expect(state.phase).toBe('finished')
		expect(finishFraction).toBeLessThan(1)
		expect(state.elapsed).toBeCloseTo(
			(run.ticks - 1 + finishFraction) * RACE_TICK_SECONDS,
			10,
		)
		expect(state.vehicles[0]?.finishedAt).toBeCloseTo(state.elapsed, 10)
		expect(finishEvents).toBe(1)
	})

	it('recovers a temporary run and clears visual continuity', () => {
		const trial = new DriftTrial(sBendSeconds)
		let state = runningState(trial)
		for (let tick = 0; tick < 24; tick++)
			state = advance(trial, state, quiet).state
		const prior = trial.read()
		const dirty: RaceState = {
			...state,
			cameraHints: { ...state.cameraHints, directionChangeSeconds: 1 },
			effects: {
				...state.effects,
				skids: [
					{
						start: { x: 0, y: 0 },
						end: { x: 1, y: 1 },
						life: 1,
						maxLife: 1,
						width: 1,
					},
				],
			},
		}
		const recovered = trial.recover(dirty)
		expect(trial.read().ticks).toBe(prior.ticks)
		expect(trial.read().progress.advancing).toBe(false)
		expect(recovered.effects).toEqual(createRaceEffectsState())
		expect(recovered.cameraHints.directionChangeSeconds ?? 0).toBe(0)
		expect(recovered.vehicles[0]?.currentSurface).toBe('street')
	})

	it('reports timeout as DNF without a completed finish event or finished vehicle time', () => {
		const trial = new DriftTrial(1)
		let state = runningState(trial, createState(timeoutPath))
		let finishEvents = 0
		for (let tick = 0; tick < trial.read().limitTicks; tick++) {
			const result = advance(trial, state, quiet)
			state = result.state
			finishEvents += Number(
				result.events.some((event) => event.type === 'race-finished'),
			)
		}
		expect(trial.read().status).toBe('dnf')
		expect(state.phase).toBe('finished')
		expect(state.vehicles[0]?.finishedAt).toBeNull()
		expect(finishEvents).toBe(0)
	})

	it('reinitializes a clean run for retry', () => {
		const trial = new DriftTrial(sBendSeconds)
		const initial = createState()
		const running = runningState(trial, initial)
		const advanced = advance(trial, running, {
			steering: 1,
			throttle: 1,
			braking: false,
		}).state
		expect(advanced.tick).toBeGreaterThan(running.tick)
		const restarted = trial.initialize(initial)
		expect(trial.read()).toMatchObject({
			status: 'driving',
			ticks: 0,
			score: { banked: 0, pending: 0, multiplier: 1 },
		})
		expect(restarted.phase).toBe(initial.phase)
		expect(restarted.vehicles[0]?.x).toBe(trial.read().start.x)
	})
})
