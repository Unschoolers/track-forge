import { AI_CATCH_UP, CAR_SPECS, SURFACE_SPECS, VEHICLE_TERRAIN_SPECS } from '@/domain/config'
import type { CarId, SurfaceId } from '@/domain/model'
import { brakingTractionForSurface, VEHICLE_DYNAMICS_TUNING, type CarPhysicsSpec, type TerrainPhysicsModifier } from '@/domain/race/vehiclePhysicsConfig'
import { clamp } from '@/domain/geometry/math'
import type { PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { turnAmountAt } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/pathBuilder'

const SHARP_BEND_SAFETY_BASE = 0.32
const SHARP_BEND_SAFETY_GAIN = 1.25
const SHARP_BEND_SAFETY_MAX = 0.9

const BRAKE_LOOKAHEAD = [0, 6, 12, 20, 30, 42, 58, 78, 100]
// Ice and loose dirt offer much less braking force than pavement. At racing
// speed the stopping distance can exceed the ordinary 600-unit preview.
// Check only those low-traction hazards farther ahead: widening the entire
// scan would over-brake fast asphalt courses.
// Six-unit spacing matches resampled road arc-length. A sparse long scan can
// skip a sharp icy apex entirely, falsely permitting full-speed approach.
const LOW_GRIP_BRAKE_LOOKAHEAD = Array.from({ length: 18 }, (_, i) => 106 + i * 6)
const ENTRY_BRAKE_LOOKAHEAD = [...BRAKE_LOOKAHEAD, ...LOW_GRIP_BRAKE_LOOKAHEAD]
// Braking distance grows with speed squared. Reuse the road's regular sample
// spacing for a longer preview only when a rival is allowed extra speed.
const CATCH_UP_SAMPLE_SPACING = 6
const CATCH_UP_BRAKE_LOOKAHEAD = Array.from({
  length: Math.ceil((ENTRY_BRAKE_LOOKAHEAD.at(-1) ?? 100) *
    (1 + AI_CATCH_UP.maximumSpeedBonus) ** 2 / CATCH_UP_SAMPLE_SPACING) + 1,
}, (_, i) => i * CATCH_UP_SAMPLE_SPACING)
const BRAKE_TRACTION = VEHICLE_DYNAMICS_TUNING.forces.gravityAcceleration *
  VEHICLE_DYNAMICS_TUNING.forces.brakeGripUsage
const PAVEMENT_PREVIEW = [0, 6, 12, 20, 30, 39, 48, 58]
const RECENT_SURFACE_SAMPLES = [8, 18]
const PAVEMENT_FULL_PACE_TURN = 0.23
const PAVEMENT_BASE_PACE_TURN = 0.68
const PAVEMENT_SWITCHBACK_TURN = 0.32
const pavementPreviewByPath = new WeakMap<RoadPath, Map<number, number>>()
const smoothRoadByPath = new WeakMap<RoadPath, boolean>()
const racingPavementByPath = new WeakMap<RoadPath, Map<number, number>>()
const SHARP_LOCAL_TURN = 0.2
const MAX_SHARP_SAMPLE_FRACTION = 0.012
const MIN_PAVED_SAMPLE_FRACTION = 0.95
// High-speed pavement pursuit can only increase corner pace on true sweeps.
// At the western Roundabout hairpin, six-sample curvature reaches ~0.41:
// the old 0.50/0.57 gate incorrectly granted the full 2.15x pace multiplier,
// so Red and Blue reached the turn at 300+ without meaningful braking.
// Fade this allowance *before* tight turn-in; steering and tire physics stay unchanged.
const RACING_PAVEMENT_FULL_PACE_TURN = 0.2
const RACING_PAVEMENT_BASE_PACE_TURN = 0.34

/** Fraction of extra pavement pace a sweeping approach can support. */
export function sweepingPavementAllowance(path: RoadPath, index: number, reversed: boolean): number {
  let preview = pavementPreviewByPath.get(path)
  if (!preview) {
    preview = new Map()
    pavementPreviewByPath.set(path, preview)
  }
  const key = reversed ? -index - 1 : index
  const cached = preview.get(key)
  if (cached !== undefined) return cached

  const count = path.points.length
  const direction = reversed ? -1 : 1
  const scan = scanPavementSweep(path, index, direction)
  const paved = count > 0 && scan.paved && hasRecentPavement(path, index, direction)
  const sweep = 1 - clamp((scan.peakTurn - PAVEMENT_FULL_PACE_TURN) /
    (PAVEMENT_BASE_PACE_TURN - PAVEMENT_FULL_PACE_TURN), 0, 1)
  // Signed turn cancels through a switchback even though both bends need grip.
  const directionChanges = scan.absoluteTurn - Math.abs(scan.netTurn)
  const allowance = paved ? sweep * (1 - clamp(directionChanges / PAVEMENT_SWITCHBACK_TURN, 0, 1)) : 0
  preview.set(key, allowance)
  return allowance
}

function scanPavementSweep(path: RoadPath, index: number, direction: number) {
  const count = path.points.length
  let paved = count > 0
  let peakTurn = 0
  let absoluteTurn = 0
  let netTurn = 0
  for (const offset of PAVEMENT_PREVIEW) {
    const rawIndex = index + direction * offset
    if (!path.closed && (rawIndex < 0 || rawIndex >= count)) break
    if (path.points[wrappedIndex(rawIndex, count)]?.surface !== 'street') { paved = false; break }
    const turn = turnAmountAt(path, rawIndex, 6)
    peakTurn = Math.max(peakTurn, Math.abs(turn))
    absoluteTurn += Math.abs(turn)
    netTurn += turn
  }
  return { paved, peakTurn, absoluteTurn, netTurn }
}

function hasRecentPavement(path: RoadPath, index: number, direction: number): boolean {
  const count = path.points.length
  for (const offset of RECENT_SURFACE_SAMPLES) {
    const rawIndex = index - direction * offset
    if (!path.closed && (rawIndex < 0 || rawIndex >= count)) break
    if (path.points[wrappedIndex(rawIndex, count)]?.surface !== 'street') return false
  }
  return true
}

function wrappedIndex(index: number, count: number): number { return ((index % count) + count) % count }

/** Wider steering targets work best where the road bends and grip stay consistent. */
export function racingPavementAllowance(path: RoadPath, index: number, reversed: boolean): number {
  const count = path.points.length
  if (!count || !supportsWidePursuit(path)) return 0

  let preview = racingPavementByPath.get(path)
  if (!preview) {
    preview = new Map()
    racingPavementByPath.set(path, preview)
  }
  const key = reversed ? -index - 1 : index
  const cached = preview.get(key)
  if (cached !== undefined) return cached

  const direction = reversed ? -1 : 1
  let peakTurn = 0
  let paved = true
  // Look back through the corner exit and ahead through the braking horizon.
  for (let offset = -15; offset <= 100; offset += 3) {
    const raw = index + direction * offset
    if (!path.closed && (raw < 0 || raw >= count)) continue
    const sample = ((raw % count) + count) % count
    if (path.points[sample]?.surface !== 'street') {
      paved = false
      break
    }
    peakTurn = Math.max(peakTurn, Math.abs(turnAmountAt(path, sample, 6)))
  }
  const allowance = paved ? 1 - clamp((peakTurn - RACING_PAVEMENT_FULL_PACE_TURN) /
    (RACING_PAVEMENT_BASE_PACE_TURN - RACING_PAVEMENT_FULL_PACE_TURN), 0, 1) : 0
  preview.set(key, allowance)
  return allowance
}

function supportsWidePursuit(path: RoadPath): boolean {
  const cached = smoothRoadByPath.get(path)
  if (cached !== undefined) return cached

  let pavedSamples = 0
  let sharpSamples = 0
  for (const [index, point] of path.points.entries()) {
    if (point.surface === 'street') pavedSamples++
    if (Math.abs(turnAmountAt(path, index, 2)) > SHARP_LOCAL_TURN) sharpSamples++
  }
  const count = path.points.length
  // Stay on the shorter steering profile when tight turns or loose surfaces
  // recur. Frequent transitions can unsettle the car between corners.
  const supportsWide = pavedSamples / count >= MIN_PAVED_SAMPLE_FRACTION &&
    sharpSamples / count <= MAX_SHARP_SAMPLE_FRACTION
  smoothRoadByPath.set(path, supportsWide)
  return supportsWide
}

/**
 * Translate a small speed correction into a brake-pedal command. A stronger
 * service brake needs less pressure for the same correction. Blend back to
 * full pressure for severe overspeed; emergency braking bypasses this helper.
 */
export function correctionBrakePressure(car: CarPhysicsSpec, surface: SurfaceId | 'grass', pressure: number): number {
  const multiplier = brakingTractionForSurface(car, surface) / car.brakingTractionScale
  if (multiplier <= 1) return pressure
  return pressure * (1 / multiplier + (1 - 1 / multiplier) * pressure ** 2)
}

function plannedEntryBrakeTraction(
  path: RoadPath, nearestIndex: number, reversed: boolean,
  { bend, surface, carId, useAutomaticCornerPlanning, playerPhysics }: {
    bend: number; surface: SurfaceId; carId: CarId; useAutomaticCornerPlanning: boolean; playerPhysics?: PlayerPhysicsOverride | undefined
  },
): number {
  // Peak pavement service-brake force is not a cornering capability.
  // Red needs time to release the brake and rotate before a tight apex.
  // Keep its proven approach budget through technical bends/transitions;
  // exploit the added straight-line braking capacity on gentle paved sweeps.
  const chassis = playerPhysics?.car ?? CAR_SPECS[carId]
  const serviceTraction = brakingTractionForSurface(chassis, surface)
  const extraBrakeAllowance = serviceTraction > chassis.brakingTractionScale
    ? (1 - clamp((bend - 0.045) / 0.10, 0, 1)) *
      sweepingPavementAllowance(path, nearestIndex, reversed)
    : 0
  // Authored racing lines already own their approach and brake timing.
  const plannedBrakeTraction = useAutomaticCornerPlanning
    ? chassis.brakingTractionScale + (serviceTraction - chassis.brakingTractionScale) * extraBrakeAllowance
    : serviceTraction
  return plannedBrakeTraction
}

function entryPaceFactors(
  { steeringResponse, grip, turningPace, bend, iceApexReserve, surface, useAutomaticCornerPlanning }: {
    steeringResponse: number; grip: number; turningPace: number; bend: number; iceApexReserve: number; surface: SurfaceId; useAutomaticCornerPlanning: boolean
  },
) {
  const agileGripBonus = useAutomaticCornerPlanning
    ? Math.min(0.12, Math.max(0, steeringResponse - 1) * 0.3) *
      clamp((grip - 0.75) / 0.2, 0, 1)
    : 0
  const corneringPace = 1 - (1 - turningPace - agileGripBonus) * clamp(bend / 0.1, 0, 1)
  const icePace = useAutomaticCornerPlanning && surface === 'ice' && bend >= 0.001
    ? 1 - iceApexReserve * clamp(bend / 0.12, 0, 1) : 1
  return { corneringPace, icePace }
}

function targetApexSpeed({ bend, grip, surfaceMax, straightSpeed, steeringResponse, cornerSafety, useSharpBendSafety, fastCorners }: {
  bend: number; grip: number; surfaceMax: number; straightSpeed: number; steeringResponse: number;
  cornerSafety: number; useSharpBendSafety: boolean; fastCorners: boolean
}): number {
  const cornerBaseline = fastCorners ? 270 : 225
  const sharpBendSafety = clamp(SHARP_BEND_SAFETY_BASE + bend * SHARP_BEND_SAFETY_GAIN, 0, SHARP_BEND_SAFETY_MAX)
  const effectiveSafety = useSharpBendSafety ? Math.max(cornerSafety, sharpBendSafety) : cornerSafety
  const nimbleGrip = Math.max(0, steeringResponse - 1) * clamp((grip - 0.75) / 0.2, 0, 1)
  const apexMinimum = 70 + Math.min(14, nimbleGrip * 35)
  return bend < 0.001 ? surfaceMax : Math.min(surfaceMax, clamp(
    (cornerBaseline - bend * (fastCorners ? 600 : 350) * effectiveSafety) * Math.sqrt(grip) +
      Math.max(0, straightSpeed - cornerBaseline) * Math.exp(-bend * (fastCorners ? 1.5 : 20)),
    apexMinimum, straightSpeed,
  ))
}

function forwardArcDistance(path: RoadPath, start: number, end: number, direction: number): number {
  let distance = direction * (end - start)
  if (path.closed && distance < 0) distance += path.totalLength
  return Math.max(0, distance)
}

function outsideOpenPath(path: RoadPath, index: number): boolean {
  return !path.closed && (index < 0 || index >= path.points.length)
}

function automaticTurningPace(steeringResponse: number, enabled: boolean): number {
  return enabled ? clamp(steeringResponse, 0.84, 1) : 1
}

type EntryCar = Pick<CarPhysicsSpec, 'max' | 'grip' | 'brake' | 'steer' | 'yawInertia'>

interface EntryPreview {
  path: RoadPath
  nearestIndex: number
  reversed: boolean
  direction: number
  startDistance: number
  car: EntryCar
  carId: CarId
  playerPhysics: PlayerPhysicsOverride | undefined
  terrainSpecs: PlayerPhysicsOverride['terrain']
  straightSpeed: number
  straightSpeedMultiplier: number
  steeringResponse: number
  turningPace: number
  iceApexReserve: number
  cornerSafety: number
  useSharpBendSafety: boolean
  fastCorners: boolean
  useAutomaticCornerPlanning: boolean
}

function sampleEntrySpeed(preview: EntryPreview, index: number, point: RoadPath['points'][number], step: number): number {
  const { path, nearestIndex, reversed, direction, startDistance, car, carId, playerPhysics,
    terrainSpecs, straightSpeed, straightSpeedMultiplier, steeringResponse, turningPace,
    iceApexReserve, cornerSafety, useSharpBendSafety, fastCorners, useAutomaticCornerPlanning } = preview
  const assisted = straightSpeedMultiplier > 1
  const surface = SURFACE_SPECS[point.surface]
  const terrain: TerrainPhysicsModifier = terrainSpecs[point.surface]
  if (!assisted && step > 100 && surface.grip * terrain.grip >= 0.82) return Number.POSITIVE_INFINITY
  const bend = Math.abs(turnAmountAt(path, index, 6))
  const grip = car.grip * surface.grip * terrain.grip * (terrain.highSpeedGrip ?? 1)
  const surfaceMax = straightSpeed * surface.max * terrain.max
  const apexSpeed = bend < 0.001 && assisted
    ? surfaceMax * straightSpeedMultiplier
    : targetApexSpeed({ bend, grip, surfaceMax, straightSpeed, steeringResponse, cornerSafety, useSharpBendSafety, fastCorners })
  const distance = forwardArcDistance(path, startDistance, point.distance, direction)
  const plannedBrakeTraction = plannedEntryBrakeTraction(path, nearestIndex, reversed, { bend, surface: point.surface, carId, useAutomaticCornerPlanning, playerPhysics })
  const brakeDeceleration = Math.min(95 * car.brake * surface.brake * terrain.brake, grip * BRAKE_TRACTION) *
    VEHICLE_DYNAMICS_TUNING.forces.brakingTractionScale * plannedBrakeTraction
  const { corneringPace, icePace } = entryPaceFactors({ steeringResponse, grip, turningPace, bend, iceApexReserve, surface: point.surface, useAutomaticCornerPlanning })
  return Math.sqrt((apexSpeed * corneringPace * icePace) ** 2 + 2 * brakeDeceleration * distance)
}

function scanEntryPreview(preview: EntryPreview): number {
  const { path, nearestIndex, direction, straightSpeed, straightSpeedMultiplier } = preview
  const count = path.points.length
  const assisted = straightSpeedMultiplier > 1
  let allowed = straightSpeed * straightSpeedMultiplier
  const lookahead = assisted ? CATCH_UP_BRAKE_LOOKAHEAD : ENTRY_BRAKE_LOOKAHEAD
  for (const step of lookahead) {
    if (assisted && step >= count) break
    const raw = nearestIndex + direction * step
    if (outsideOpenPath(path, raw)) break
    const index = ((raw % count) + count) % count
    const point = path.points[index]
    if (!point) continue
    const entrySpeed = sampleEntrySpeed(preview, index, point, step)
    allowed = Math.min(allowed, entrySpeed)
  }
  return allowed
}

/**
 * Predict a safe entry speed through the next bends. For every sampled apex,
 * allow only the speed that could still brake down to its corner speed.
 * Distances are actual path arc-lengths, including reverse/wrap races.
 */
export function safeEntrySpeedAhead(
  path: RoadPath,
  nearestIndex: number,
  reversed: boolean,
  cornerSafety: number,
  { car = CAR_SPECS.blue, pace = 1, carId = 'blue', useSharpBendSafety = false, fastCorners = false,
    useAutomaticCornerPlanning = true, iceApexPaceScale = 1, straightSpeedMultiplier = 1, playerPhysics }: {
    car?: EntryCar | undefined
    pace?: number | undefined
    carId?: CarId | undefined
    useSharpBendSafety?: boolean | undefined
    fastCorners?: boolean | undefined
    useAutomaticCornerPlanning?: boolean | undefined
    iceApexPaceScale?: number | undefined
    straightSpeedMultiplier?: number | undefined
    playerPhysics?: PlayerPhysicsOverride | undefined
  } = {},
): number {
  const count = path.points.length
  if (path.totalLength <= 0) return 225
  const at = path.points[((nearestIndex % count) + count) % count]
  if (!at) return 225
  const direction = reversed ? -1 : 1
  const straightSpeed = car.max * pace
  // Higher tire grip does not make a heavy, slow-yaw chassis turn instantly.
  // Apply the correction only near bends; straight-line pace is untouched.
  const steeringResponse = Math.sqrt(
    (car.steer / CAR_SPECS.blue.steer) *
    (CAR_SPECS.blue.yawInertia / Math.max(1, car.yawInertia)),
  )
  // Keep the cautious yaw penalty for slower chassis. Agile, high-grip cars
  // can rotate through an apex more quickly, but only when the CURRENT
  // surface has enough real tire grip to support it. This deliberately gives
  // no bonus on ice and does not change car physics or surface speed limits.
  const turningPace = automaticTurningPace(steeringResponse, useAutomaticCornerPlanning)
  const iceApexReserve = 1 - clamp(iceApexPaceScale, 0, 1)
  const terrainSpecs = playerPhysics?.terrain ?? VEHICLE_TERRAIN_SPECS[carId]
  const preview: EntryPreview = {
    path, nearestIndex, reversed, direction, startDistance: at.distance, car, carId,
    playerPhysics, terrainSpecs, straightSpeed, straightSpeedMultiplier, steeringResponse,
    turningPace, iceApexReserve, cornerSafety, useSharpBendSafety, fastCorners, useAutomaticCornerPlanning,
  }
  return scanEntryPreview(preview)
}
