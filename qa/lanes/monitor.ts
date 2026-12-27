import { ROAD_GEOMETRY } from '@/domain/config'
import type { CarId } from '@/domain/model'
import type { RaceStepResult } from '@/domain/race/raceEngine'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { roadGateCrossingFraction } from '@/domain/race/progress'
import { roadGateGeometry } from '@/domain/track/trackGeometry'
import { PLAYER_ROUTE_WINDOW, raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { isLocalPlayerProjection } from './playerProjection'

export type LaneIssueCode =
	| 'missed-gate'
	| 'off-road'
	| 'lane-deviation'
	| 'wrong-way'
	| 'stalled'
	| 'path-jump'
	| 'support-reacquired'
	| 'local-projection'
	| 'invalid-state'
	| 'invalid-lane'
	| 'recovery'
	| 'timeout'

export interface LaneLocation {
	readonly time: number
	readonly vehicleId: string
	readonly x: number
	readonly y: number
	readonly pathIndex: number
	readonly sectionId: string
}
export interface LaneIssue extends LaneLocation {
	readonly code: LaneIssueCode
	readonly severity: 'warning' | 'error'
	readonly detail: string
}
export interface LaneSample extends LaneLocation {
	readonly car: CarId
	readonly z: number
	readonly speed: number
	readonly angle?: number
	readonly yawRate?: number
	readonly slip?: number
	readonly steering?: number
	readonly braking?: boolean
	readonly surface?: string
	readonly lap?: number
	readonly lane: number
	readonly targetLane: number
	readonly onRoad: boolean
	readonly roadDistance?: number
	readonly offRoadSeconds?: number
	readonly grounded: boolean
	readonly phase: string
}
export interface VehicleMetrics {
	readonly vehicleId: string
	readonly car: CarId
	readonly finishedAt: number | null
	readonly laps: number
	readonly maxLaneError: number
	readonly offRoadSeconds: number
	readonly recoveries: number
}
interface Observation {
	durations: Partial<Record<LaneIssueCode, number>>
	active: Set<LaneIssueCode>
	progress: number
	bestProgress: number
	lastProgressTime: number
	metrics: VehicleMetrics
}

function progressDetail(
	vehicle: RaceVehicle,
	before: RaceVehicle | undefined,
	delta: number,
	displacement: number,
	motionBound: number,
): string {
	return vehicle.player ? JSON.stringify({
		roadDelta: delta, displacement, motionBound,
		before: before && { index: before.pathIndex, x: before.x, y: before.y,
			speed: before.speed, lap: before.lap, gate: before.nextSector,
			anchor: before.recoveryAnchorIndex, reacquired: before.recoveryReacquiredIndex },
		after: { index: vehicle.pathIndex, x: vehicle.x, y: vehicle.y,
			speed: vehicle.speed, lap: vehicle.lap, gate: vehicle.nextSector,
			anchor: vehicle.recoveryAnchorIndex, reacquired: vehicle.recoveryReacquiredIndex },
	}) : `Road progress jumped ${Math.abs(delta).toFixed(1)} units in one physics step`
}

const finiteVehicle = (v: RaceVehicle) =>
	[
		v.x,
		v.y,
		v.z,
		v.vx,
		v.vy,
		v.angle,
		v.speed,
		v.yawRate,
		v.lane,
		v.pathIndex,
		v.pathDistance,
		v.verticalVelocity,
		v.ai?.targetLane ?? 0,
		v.ai?.steer ?? 0,
	].every(Number.isFinite)

function monitorContext(race: RaceState, vehicle: RaceVehicle) {
	// The shared pavement supports both approaches before a driver commits.
	return race.path.splits?.length ? raceVehicleContext(race, vehicle) : getVehicleStepContext(race.path, vehicle)
}

export function sampleLaneVehicle(
	race: RaceState,
	vehicle: RaceVehicle,
): LaneSample {
	const context = monitorContext(race, vehicle)
	const lane =
		(vehicle.x - context.nearest.point.x) * context.normal.x +
		(vehicle.y - context.nearest.point.y) * context.normal.y
	return {
		time: race.elapsed,
		vehicleId: vehicle.id,
		car: vehicle.car,
		x: vehicle.x,
		y: vehicle.y,
		z: vehicle.z,
		pathIndex: vehicle.pathIndex,
		sectionId: context.nearest.point.sectionId,
		speed: vehicle.speed,
		angle: vehicle.angle,
		yawRate: vehicle.yawRate,
		slip: vehicle.slip,
		steering: vehicle.ai?.steer ?? 0,
		braking: vehicle.braking,
		surface: vehicle.currentSurface,
		lap: vehicle.lap,
		lane,
		targetLane: vehicle.ai?.targetLane ?? lane,
		onRoad: context.onRoad,
		roadDistance: context.nearest.distance,
		offRoadSeconds: vehicle.aiOffRoadSeconds ?? 0,
		grounded: vehicle.grounded,
		phase: vehicle.ai?.phase ?? 'unknown',
	}
}

export class LaneMonitor {
	readonly issues: LaneIssue[] = []
	samples: LaneSample[] = []
	private readonly observations = new Map<string, Observation>()

	constructor(initial: RaceState) {
		for (const vehicle of initial.vehicles) {
			this.observations.set(vehicle.id, {
				durations: {},
				active: new Set(),
				progress: 0,
				bestProgress: 0,
				lastProgressTime: initial.elapsed,
				metrics: {
					vehicleId: vehicle.id,
					car: vehicle.car,
					finishedAt: null,
					laps: 0,
					maxLaneError: 0,
					offRoadSeconds: 0,
					recoveries: 0,
				},
			})
		}
	}

	metrics(): VehicleMetrics[] {
		return [...this.observations.values()].map(({ metrics }) => ({
			...metrics,
		}))
	}

	private location(race: RaceState, vehicle: RaceVehicle): LaneLocation {
		const point = race.path.points[vehicle.pathIndex] ?? race.path.points[0]
		return {
			time: race.elapsed,
			vehicleId: vehicle.id,
			x: Number.isFinite(vehicle.x) ? vehicle.x : (point?.x ?? 0),
			y: Number.isFinite(vehicle.y) ? vehicle.y : (point?.y ?? 0),
			pathIndex: Number.isInteger(vehicle.pathIndex) ? vehicle.pathIndex : 0,
			sectionId: point?.sectionId ?? 'unknown',
		}
	}

	private condition(
		observation: Observation,
		sample: LaneLocation,
		code: LaneIssueCode,
		{ condition, duration, dt, severity, detail }: { condition: boolean; duration: number; dt: number; severity: LaneIssue['severity']; detail: string },
	): void {
		if (!condition) {
			observation.durations[code] = 0
			observation.active.delete(code)
			return
		}
		const elapsed = (observation.durations[code] ?? 0) + dt
		observation.durations[code] = elapsed
		if (elapsed + 1e-9 < duration || observation.active.has(code)) return
		observation.active.add(code)
		this.issues.push({ ...sample, code, severity, detail })
	}

	observe(previous: RaceState, result: RaceStepResult, dt: number): void {
		const race = result.state
		this.samples = []
		const recovered = new Set<string>()
		const alreadyFinished = new Set(
			previous.vehicles.filter((vehicle) => vehicle.finishedAt !== null).map((vehicle) => vehicle.id),
		)
		this.observeRecoveries(race, result, alreadyFinished, recovered)
		for (const vehicle of race.vehicles) {
			this.observeVehicle(previous, race, result, { vehicle, dt, recovered, alreadyFinished })
		}
	}

	private observeRecoveries(
		race: RaceState,
		result: RaceStepResult,
		alreadyFinished: ReadonlySet<string>,
		recovered: Set<string>,
	): void {
		for (const event of result.events) {
			if (event.type !== 'vehicle-recovered' || alreadyFinished.has(event.vehicleId)) continue
			recovered.add(event.vehicleId)
			this.issues.push({
				time: race.elapsed, vehicleId: event.vehicleId, x: event.x, y: event.y,
				pathIndex: event.pathIndex,
				sectionId: race.path.points[event.pathIndex]?.sectionId ?? 'unknown',
				code: 'recovery', severity: 'error', detail: `Automatic ${event.reason} recovery`,
			})
			const observation = this.observations.get(event.vehicleId)
			if (!observation) continue
			observation.metrics = { ...observation.metrics, recoveries: observation.metrics.recoveries + 1 }
			observation.lastProgressTime = race.elapsed
		}
	}

	private observeVehicle(
		previous: RaceState,
		race: RaceState,
		result: RaceStepResult,
		{ vehicle, dt, recovered, alreadyFinished }: { vehicle: RaceVehicle; dt: number; recovered: ReadonlySet<string>; alreadyFinished: ReadonlySet<string> },
	): void {
		const observation = this.observations.get(vehicle.id)
		if (!observation) return
		observation.metrics = { ...observation.metrics, finishedAt: vehicle.finishedAt, laps: vehicle.lap }
		if (alreadyFinished.has(vehicle.id)) {
			if (finiteVehicle(vehicle)) this.samples.push(sampleLaneVehicle(race, vehicle))
			return
		}
		const location = this.location(race, vehicle)
		const valid = finiteVehicle(vehicle) && Number.isInteger(vehicle.pathIndex) &&
			vehicle.pathIndex >= 0 && vehicle.pathIndex < race.path.points.length
		this.condition(observation, location, 'invalid-state', { condition: !valid, duration: 0, dt, severity: 'error',
			detail: 'Non-finite or invalid vehicle state' })
		if (!valid) return
		const context = monitorContext(race, vehicle)
		const lane = (vehicle.x - context.nearest.point.x) * context.normal.x +
			(vehicle.y - context.nearest.point.y) * context.normal.y
		const targetLane = vehicle.ai?.targetLane ?? lane
		const laneError = Math.abs(lane - targetLane)
		const sample = this.createSample(vehicle, location, context, lane, targetLane)
		this.samples.push(sample)
		observation.metrics = { ...observation.metrics,
			maxLaneError: Math.max(observation.metrics.maxLaneError, laneError),
			offRoadSeconds: observation.metrics.offRoadSeconds + (context.onRoad ? 0 : dt),
		}
		this.observeLaneConditions(observation, sample, race, { vehicle, context, targetLane, laneError, dt })
		this.observeMissedGate(previous, race, vehicle, sample, context.onRoad)
		this.observeProgress(previous, race, result, { vehicle, sample, observation, recovered, dt })
		this.condition(observation, sample, 'stalled',
			{ condition: race.elapsed - observation.lastProgressTime >= 5, duration: 0, dt, severity: 'warning',
			detail: 'No forward route progress for at least 5 s' })
	}

	private createSample(
		vehicle: RaceVehicle,
		location: LaneLocation,
		context: ReturnType<typeof getVehicleStepContext>,
		lane: number,
		targetLane: number,
	): LaneSample {
		return {
			...location, car: vehicle.car, z: vehicle.z, speed: vehicle.speed,
			angle: vehicle.angle, yawRate: vehicle.yawRate, slip: vehicle.slip,
			steering: vehicle.ai?.steer ?? 0, braking: vehicle.braking,
			surface: vehicle.currentSurface, lap: vehicle.lap, lane, targetLane,
			onRoad: context.onRoad, roadDistance: context.nearest.distance,
			offRoadSeconds: vehicle.aiOffRoadSeconds ?? 0, grounded: vehicle.grounded,
			phase: vehicle.ai?.phase ?? 'unknown',
		}
	}

	private observeLaneConditions(
		observation: Observation, sample: LaneSample, race: RaceState, { vehicle, context, targetLane, laneError, dt }: {
    vehicle: RaceVehicle
    context: ReturnType<typeof getVehicleStepContext>
    targetLane: number
    laneError: number
    dt: number
  },
	): void {
		this.condition(observation, sample, 'invalid-lane',
			{ condition: !vehicle.player && vehicle.ai !== null && Math.abs(targetLane) > ROAD_GEOMETRY.maxLane,
			duration: 0, dt, severity: 'error', detail: `Planned lane ${targetLane.toFixed(1)} exceeds road lane bounds` })
		this.condition(observation, sample, 'off-road', { condition: !context.onRoad, duration: 0.25, dt, severity: 'warning',
			detail: 'Off the supported road for at least 0.25 s' })
		this.condition(observation, sample, 'lane-deviation', { condition: context.onRoad && laneError > 18, duration: 1, dt, severity: 'warning',
			detail: `Target lane missed by ${laneError.toFixed(1)} units for at least 1 s` })
		const directedSpeed = (vehicle.vx * context.tangent.x + vehicle.vy * context.tangent.y) *
			(race.reversed ? -1 : 1)
		this.condition(observation, sample, 'wrong-way', { condition: context.onRoad && directedSpeed < -15,
			duration: 0.75, dt, severity: 'warning', detail: 'Moving against race direction for at least 0.75 s' })
	}

	private observeMissedGate(
		previous: RaceState, race: RaceState, vehicle: RaceVehicle,
		sample: LaneSample, onRoad: boolean,
	): void {
		const before = previous.vehicles.find(candidate => candidate.id === vehicle.id)
		const missed = vehicle.player ? race.missedCheckpoint : vehicle.missedCheckpoint
		const priorMiss = before?.player ? previous.missedCheckpoint : before?.missedCheckpoint
		if (!before || !missed || priorMiss?.gate === missed.gate) return
		const gateIndex = pendingTimingGateIndex(race, missed.gate)
		const crossing = roadGateCrossingFraction(race.path, before, vehicle, gateIndex, { roadRadius: Infinity, reversed: race.reversed })
		const geometry = roadGateGeometry(race.path, gateIndex)
		this.issues.push({ ...sample, code: 'missed-gate', severity: 'warning', detail: JSON.stringify({
			gate: missed.gate, gateIndex, crossing, geometry, onRoad,
			roadDistance: sample.roadDistance, offRoadSeconds: sample.offRoadSeconds,
			before: { x: before.x, y: before.y, z: before.z, pathIndex: before.pathIndex, speed: before.speed },
			after: { x: vehicle.x, y: vehicle.y, z: vehicle.z, pathIndex: vehicle.pathIndex, speed: vehicle.speed },
		}) })
	}

	private observeProgress(
		previous: RaceState, race: RaceState, result: RaceStepResult, { vehicle, sample, observation, recovered, dt }: {
    vehicle: RaceVehicle
    sample: LaneSample
    observation: Observation
    recovered: ReadonlySet<string>
    dt: number
  },
	): void {
		const before = previous.vehicles.find(candidate => candidate.id === vehicle.id)
		const previousDistance = before && race.path.points[before.pathIndex]?.distance
		const distance = race.path.points[vehicle.pathIndex]?.distance
		if (previousDistance === undefined || distance === undefined || recovered.has(vehicle.id)) return
		const delta = this.progressDelta(race, distance, previousDistance)
		const jump = Math.abs(delta) > Math.max(40, Math.max(before?.speed ?? 0, vehicle.speed) * dt * 3 + 12)
		const crossedGate = result.events.some(event => event.type === 'gate-crossed' && event.vehicleId === vehicle.id)
		const motion = this.progressMotion(race, before, vehicle, { jump, crossedGate, delta, dt })
		this.condition(observation, sample, 'support-reacquired', { condition: motion.supportReacquired, duration: 0, dt, severity: 'warning', detail: motion.detail })
		this.condition(observation, sample, 'local-projection', { condition: motion.localProjection, duration: 0, dt, severity: 'warning', detail: motion.detail })
		this.condition(observation, sample, 'path-jump', { condition: jump && !motion.supportReacquired && !motion.localProjection,
			duration: 0, dt, severity: 'error', detail: motion.detail })
		if (!jump) observation.progress += delta * (race.reversed ? -1 : 1)
		if (observation.progress > observation.bestProgress + 6) {
			observation.bestProgress = observation.progress
			observation.lastProgressTime = race.elapsed
		}
	}

	private progressDelta(race: RaceState, distance: number, previousDistance: number): number {
		let delta = distance - previousDistance
		const length = race.path.totalLength
		if (race.path.closed && delta > length / 2) delta -= length
		if (race.path.closed && delta < -length / 2) delta += length
		return delta
	}

	private progressMotion(
		race: RaceState, before: RaceVehicle | undefined, vehicle: RaceVehicle,
		{ jump, crossedGate, delta, dt }: { jump: boolean; crossedGate: boolean; delta: number; dt: number },
	): { supportReacquired: boolean; localProjection: boolean; detail: string } {
		const displacement = before ? Math.hypot(vehicle.x - before.x, vehicle.y - before.y) : Infinity
		const motionBound = Math.max(2, Math.max(before?.speed ?? 0, vehicle.speed) * dt * 1.5 + 2)
		const supportReacquired = Boolean(jump && before && vehicle.player && before.player &&
			race.path.closed && before.recoveryAnchorIndex === undefined &&
			vehicle.recoveryAnchorIndex === before.pathIndex && vehicle.recoveryReacquiredIndex === vehicle.pathIndex &&
			before.nextSector === vehicle.nextSector && before.lap === vehicle.lap &&
			before.finishedAt === vehicle.finishedAt && !crossedGate && displacement <= motionBound)
		const localProjection = Boolean(jump && before && !supportReacquired &&
			isLocalPlayerProjection(race.path, before, vehicle, { dt, crossedGate, window: PLAYER_ROUTE_WINDOW }))
		const detail = progressDetail(vehicle, before, delta, displacement, motionBound)
		return { supportReacquired, localProjection, detail }
	}

	timeout(race: RaceState): void {
		for (const vehicle of race.vehicles) {
			if (vehicle.finishedAt === null)
				this.issues.push({
					...this.location(race, vehicle),
					code: 'timeout',
					severity: 'error',
					detail: `Did not finish ${race.totalLaps} lap(s) within ${race.elapsed.toFixed(1)} s`,
				})
		}
	}
}
