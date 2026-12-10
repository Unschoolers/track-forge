import type { CarId } from '@/domain/model'
import type { DriverInput, RaceVehicle } from '@/domain/race/raceState'
import { stepVehicle, type PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { probeContext, probePlayer, type ProbeSurface } from './balancePlayerProbes'

export const GARAGE_SURFACES = ['street', 'dirt', 'ice', 'grass'] as const
const HZ = 60
const DT = 1 / HZ
export const MIN_SLIP_SAMPLE_SPEED = 10
const COAST: DriverInput = { steering: 0, throttle: 0, braking: false }
const THROTTLE: DriverInput = { ...COAST, throttle: 1 }
const BRAKE: DriverInput = { ...COAST, braking: true }
const STEER: DriverInput = { ...COAST, steering: 0.65 }
const BRAKE_TURN: DriverInput = { ...STEER, braking: true }

function angleDelta(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

export function slipAngle(vehicle: RaceVehicle): number | null {
  if (vehicle.speed < MIN_SLIP_SAMPLE_SPEED) return null
  const direction = Math.atan2(vehicle.vy, vehicle.vx)
  return Math.abs(angleDelta(vehicle.angle, direction))
}

function integrator(surface: ProbeSurface, physics: PlayerPhysicsOverride, onRoad = surface !== 'grass') {
  const context = { ...probeContext(surface), onRoad }
  return (vehicle: RaceVehicle, input: DriverInput) => {
    const next = stepVehicle(vehicle, input, context, DT, { playerPhysics: physics })
    if (![next.x, next.y, next.angle, next.speed, next.vx, next.vy, next.yawRate].every(Number.isFinite))
      throw new Error('Non-finite garage physics: ' + vehicle.car + '/' + surface)
    return next
  }
}
type Advance = ReturnType<typeof integrator>

function straight(car: CarId, surface: ProbeSurface, advance: Advance) {
  let vehicle = probePlayer(car, surface)
  let maxSpeed = 0
  const targets = [50, 100, 150]
  const secondsToSpeed: (number | null)[] = targets.map(() => null)
  for (let frame = 1; frame <= 20 * HZ; frame++) {
    vehicle = advance(vehicle, THROTTLE)
    maxSpeed = Math.max(maxSpeed, vehicle.speed)
    targets.forEach((target, index) => {
      if (secondsToSpeed[index] === null && vehicle.speed >= target) secondsToSpeed[index] = frame * DT
    })
  }
  return { maxSpeed, finalSpeed: vehicle.speed, distance: vehicle.x, targets, secondsToSpeed }
}

function maneuver(initial: RaceVehicle, advance: Advance, input: DriverInput, maxFrames: number) {
  let vehicle = initial
  let distance = 0
  let rotation = 0
  let absoluteRotation = 0
  let peakSlip = 0
  let sumSlip = 0
  let slipSamples = 0
  let frames = 0
  while (frames < maxFrames && (!input.braking || vehicle.speed > 0.5)) {
    const next = advance(vehicle, input)
    const delta = angleDelta(vehicle.angle, next.angle)
    distance += Math.hypot(next.x - vehicle.x, next.y - vehicle.y)
    rotation += delta
    absoluteRotation += Math.abs(delta)
    const slip = slipAngle(next)
    if (slip !== null) {
      peakSlip = Math.max(peakSlip, slip)
      sumSlip += slip
      slipSamples++
    }
    vehicle = next
    frames++
  }
  const degrees = 180 / Math.PI
  return { initialSpeed: initial.speed, seconds: frames * DT, distance,
    finalSpeed: vehicle.speed, stopped: vehicle.speed <= 0.5,
    finalRotationDegrees: rotation * degrees, totalRotationDegrees: absoluteRotation * degrees,
    lateralDisplacement: vehicle.y - initial.y, forwardDisplacement: vehicle.x - initial.x,
    peakSlipDegrees: slipSamples ? peakSlip * degrees : null,
    meanSlipDegrees: slipSamples ? sumSlip * degrees / slipSamples : null, slipSamples,
    effectiveTurnRadius: absoluteRotation > 0.001 ? distance / absoluteRotation : null }
}

function transition(car: CarId, advance: Advance) {
  // Identical 150-unit/s asphalt entry, then five seconds full throttle on the destination.
  let vehicle = probePlayer(car, 'street', 150)
  const speeds: number[] = []
  for (let frame = 1; frame <= 5 * HZ; frame++) {
    vehicle = advance(vehicle, THROTTLE)
    if (frame === HZ || frame === 3 * HZ || frame === 5 * HZ) speeds.push(vehicle.speed)
  }
  return { initialSpeed: 150, sampleSeconds: [1, 3, 5], speeds, distance: vehicle.x }
}

/** Eight open-plane experiments, no AI, track geometry or race session. */
export function runGarageProbe(car: CarId, surface: ProbeSurface, physics: PlayerPhysicsOverride) {
  const advance = integrator(surface, physics)
  const run = (speed: number, input: DriverInput, seconds: number) =>
    maneuver(probePlayer(car, surface, speed), advance, input, seconds * HZ)
  return {
    straight: straight(car, surface, advance),
    braking: { low: run(80, BRAKE, 12), high: run(170, BRAKE, 12) },
    brakeTurn: { low: run(80, BRAKE_TURN, 12), high: run(170, BRAKE_TURN, 12) },
    handling: { low: run(50, STEER, 5), high: run(150, STEER, 5) },
    transition: transition(car, integrator(surface, physics, surface === 'street')),
  }
}
