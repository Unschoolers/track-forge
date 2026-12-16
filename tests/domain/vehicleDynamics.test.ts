import { describe, expect, it } from 'vitest'
import {
  stepVehicleDynamics,
  type VehicleDynamicsControl,
  type VehicleDynamicsParameters,
  type VehicleDynamicsResult,
  type VehicleDynamicsState,
} from '@/domain/race/vehicleDynamics'
import {
  CAR_PHYSICS_SPECS,
  VEHICLE_DYNAMICS_TUNING,
  type VehicleDynamicsTuning,
} from '@/domain/race/vehiclePhysicsConfig'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'

const PARAMETERS: VehicleDynamicsParameters = {
  mass: 1_250,
  wheelbase: 26,
  centerOfMassHeight: 5.2,
  yawInertia: 220_000,
  frontWeightBias: 0.54,
  cornerStiffness: 8.5,
  brakeForce: 130_000,
  recovery: 1.5,
  maxSpeed: 300,
  engineAcceleration: 210,
  maxSteerAngle: 0.48,
  grip: 1,
  brakeGrip: 1,
  rollingResistance: 1.15,
  aerodynamicResistance: 8.5,
}

const FLAT = {
  grade: 0,
  roadTangent: { x: 1, y: 0 },
  contactLoad: 1,
} as const

function run(
  initial: VehicleDynamicsState,
  control: VehicleDynamicsControl,
  frames: number,
  parameters: VehicleDynamicsParameters = PARAMETERS,
  tuning: VehicleDynamicsTuning = VEHICLE_DYNAMICS_TUNING,
): VehicleDynamicsResult {
  let state: VehicleDynamicsState = initial
  let result = stepVehicleDynamics(
    state,
    control,
    parameters,
    FLAT,
    { deltaSeconds: 1 / 60, tuning },
  )
  for (let frame = 1; frame < frames; frame += 1) {
    state = result
    result = stepVehicleDynamics(
      state,
      control,
      parameters,
      FLAT,
      { deltaSeconds: 1 / 60, tuning },
    )
  }
  return result
}

describe('dynamic bicycle vehicle model', () => {
  it('does not increase steering authority when only engine speed is boosted', () => {
    const initial = { angle: 0, vx: 270, vy: 0, yawRate: 0 }
    const control = { steering: 0.6, throttle: 0, braking: false }
    const stock = { ...PARAMETERS, rollingResistance: 0, aerodynamicResistance: 0 }
    const assisted = { ...stock, maxSpeed: stock.maxSpeed * 1.5, steeringReferenceSpeed: stock.maxSpeed }
    expect(run(initial, control, 1, assisted).yawRate).toBeCloseTo(run(initial, control, 1, stock).yawRate, 10)
  })

  it('makes weak brake control amplify existing yaw under pressure, without affecting coasting', () => {
    const initial = { angle: 0, vx: 150, vy: 0, yawRate: 0.4 }
    const brake = { steering: 0, throttle: 0, braking: true }
    const coast = { ...brake, braking: false }
    const weak = { ...PARAMETERS, brakeStabilityScale: 0.52 }
    const strong = { ...PARAMETERS, brakeStabilityScale: 1.6 }
    const stock = run(initial, brake, 1)
    expect(Math.abs(run(initial, brake, 1, weak).yawRate)).toBeGreaterThan(Math.abs(stock.yawRate))
    expect(Math.abs(run(initial, brake, 1, strong).yawRate)).toBeLessThan(Math.abs(stock.yawRate))
    expect(run(initial, coast, 12, weak)).toEqual(run(initial, coast, 12))
    expect(run(initial, coast, 12, strong)).toEqual(run(initial, coast, 12))
    const straight = { ...initial, yawRate: 0 }
    expect(run(straight, brake, 30, weak)).toEqual(run(straight, brake, 30))
  })

  it('blends brake stability with pedal pressure and leaves the released pedal unchanged', () => {
    const initial = { angle: 0, vx: 150, vy: 0, yawRate: 0.4 }
    const weak = { ...PARAMETERS, brakeStabilityScale: 0.52 }
    const strong = { ...PARAMETERS, brakeStabilityScale: 1.6 }
    const yawDifference = (parameters: VehicleDynamicsParameters, brakePressure: number) => {
      const control = { steering: 0, throttle: 0, braking: brakePressure > 0, brakePressure }
      return run(initial, control, 1, parameters).yawRate - run(initial, control, 1).yawRate
    }
    expect(yawDifference(weak, 0)).toBe(0)
    expect(yawDifference(strong, 0)).toBe(0)
    expect(yawDifference(weak, 0.5)).toBeGreaterThan(0)
    expect(yawDifference(weak, 1)).toBeGreaterThan(yawDifference(weak, 0.5))
    expect(yawDifference(strong, 0.5)).toBeLessThan(0)
    expect(yawDifference(strong, 1)).toBeLessThan(yawDifference(strong, 0.5))
  })

  it.each([1, 0.34])('keeps sustained braking and drift recovery bounded at grip %s', grip => {
    const initial = { angle: 0, vx: 170, vy: 0, yawRate: 0 }
    const braking = { steering: 0.72, throttle: 0, braking: true }
    const coast = { steering: -0.45, throttle: 0.45, braking: false }
    const stock = { ...PARAMETERS, grip }
    const weak = { ...stock, brakeStabilityScale: 0.52 }
    const strong = { ...stock, brakeStabilityScale: 1.6 }
    const weakTurn = run(initial, braking, 32, weak)
    const strongTurn = run(initial, braking, 32, strong)
    expect(weakTurn.angle).not.toBeCloseTo(strongTurn.angle, 4)
    for (const [result, parameters] of [[weakTurn, weak], [strongTurn, strong]] as const) {
      expect(Number.isFinite(result.speed)).toBe(true)
      expect(Number.isFinite(result.yawRate)).toBe(true)
      expect(Math.abs(result.yawRate)).toBeLessThanOrEqual(VEHICLE_DYNAMICS_TUNING.integration.maximumYawRate)
      const drift = { rearGripScale: 0.6, yawRate: 0.4 }
      expect(run(result, coast, 20, { ...parameters, driftAssist: drift }))
        .toEqual(run(result, coast, 20, { ...stock, driftAssist: drift }))
    }
  })

  it('increases low-speed steering authority without steering at rest or changing full-response handling', () => {
    const baseline: VehicleDynamicsTuning = {
      ...VEHICLE_DYNAMICS_TUNING,
      steering: { ...VEHICLE_DYNAMICS_TUNING.steering, lowSpeedResponseGain: 0 },
    }
    const control = { steering: 1, throttle: 0, braking: false }
    for (const grip of [1, 0.73, 0.34]) {
      const parameters = { ...PARAMETERS, grip }
      for (const speed of [5, 10, 20]) {
        const initial = { angle: 0, vx: speed, vy: 0, yawRate: 0 }
        const before = run(initial, control, 1, parameters, baseline)
        const after = run(initial, control, 1, parameters)
        expect(after.yawRate).toBeGreaterThan(before.yawRate * 1.1)
        expect(Math.atan2(after.vy, after.vx)).toBeGreaterThan(Math.atan2(before.vy, before.vx))
      }
      const stopped = run({ angle: 0, vx: 0, vy: 0, yawRate: 0 }, control, 60, parameters)
      expect(stopped.angle).toBe(0)
      expect(stopped.speed).toBe(0)
      const fast = { angle: 0, vx: 120, vy: 0, yawRate: 0 }
      expect(run(fast, control, 1, parameters)).toEqual(run(fast, control, 1, parameters, baseline))
    }
  })

  it('retains left/right symmetry and no steering authority in the air at low speed', () => {
    const initial = { angle: 0, vx: 8, vy: 0, yawRate: 0 }
    const right = run(initial, { steering: 1, throttle: 0, braking: false }, 12)
    const left = run(initial, { steering: -1, throttle: 0, braking: false }, 12)
    expect(right.angle).toBeGreaterThan(0)
    expect(left.angle).toBeCloseTo(-right.angle, 10)
    const airborne = stepVehicleDynamics(
      initial,
      { steering: 1, throttle: 0, braking: false },
      PARAMETERS,
      { ...FLAT, contactLoad: 0 },
      { deltaSeconds: 1 / 60 },
    )
    expect(airborne.yawRate).toBe(0)
    expect(airborne.angle).toBe(0)
  })

  it('reduces stopping distance by about 10% for every car, slightly more for Red', () => {
    const stoppingDistance = (carId: keyof typeof CAR_PHYSICS_SPECS, baseline: boolean): number => {
      const car = CAR_PHYSICS_SPECS[carId]
      const tuning = baseline
        ? {
            ...VEHICLE_DYNAMICS_TUNING,
            forces: { ...VEHICLE_DYNAMICS_TUNING.forces, brakingTractionScale: 1 },
          }
        : VEHICLE_DYNAMICS_TUNING
      const parameters: VehicleDynamicsParameters = {
        ...PARAMETERS,
        mass: car.mass,
        maxSpeed: car.max,
        brakeForce: car.brakeForce,
        grip: car.grip,
        brakeGrip: car.brake,
        // Isolate the previous shared ~10% braking upgrade from the new
        // independently tuned racing brake packages. Red had a 3% extra gain.
        brakingTractionScale: baseline
          ? car.brakingTractionScale / (carId === 'red' ? 1.03 : 1)
          : car.brakingTractionScale,
      }
      let state: VehicleDynamicsState = { angle: 0, vx: 220, vy: 0, yawRate: 0 }
      let distance = 0
      for (let frame = 0; frame < 360 && state.vx > 0.5; frame += 1) {
        const next = stepVehicleDynamics(
          state,
          { steering: 0, throttle: 0, braking: true },
          parameters,
          FLAT,
          { deltaSeconds: 1 / 60, tuning },
        )
        distance += next.vx / 60
        state = next
      }
      expect(state.vx).toBeLessThan(0.5)
      return distance
    }

    for (const carId of ['blue', 'red', 'green', 'yellow'] as const) {
      const ratio = stoppingDistance(carId, false) / stoppingDistance(carId, true)
      expect(ratio).toBeGreaterThan(carId === 'red' ? 0.85 : 0.88)
      expect(ratio).toBeLessThan(carId === 'red' ? 0.89 : 0.92)
    }
  })

  it('brakes progressively instead of stopping instantly', () => {
    const initial = { angle: 0, vx: 160, vy: 0, yawRate: 0 }
    const coasting = run(
      initial,
      { steering: 0, throttle: 0, braking: false },
      60,
    )
    const braking = run(
      initial,
      { steering: 0, throttle: 0, braking: true },
      60,
    )

    expect(braking.speed).toBeLessThan(coasting.speed)
    expect(braking.speed).toBeGreaterThan(35)
  })

  it('turns hard braking into a bounded lateral drift', () => {
    const initial = { angle: 0, vx: 170, vy: 0, yawRate: 0 }
    const cornering = run(
      initial,
      { steering: 0.72, throttle: 0, braking: false },
      40,
    )
    const trailBraking = run(
      initial,
      { steering: 0.72, throttle: 0, braking: true },
      40,
    )

    expect(trailBraking.lateralSpeed).not.toBe(0)
    expect(Math.abs(trailBraking.yawRate)).toBeGreaterThan(0.05)
    expect(Math.abs(trailBraking.yawRate)).toBeLessThan(2.4)
    expect(Math.abs(trailBraking.angle)).toBeGreaterThan(0.2)
    const corneringSlipAngle = Math.abs(
      Math.atan2(cornering.lateralSpeed, cornering.longitudinalSpeed),
    )
    const brakingSlipAngle = Math.abs(
      Math.atan2(
        trailBraking.lateralSpeed,
        trailBraking.longitudinalSpeed,
      ),
    )
    expect(brakingSlipAngle).toBeGreaterThan(corneringSlipAngle)
    expect(brakingSlipAngle).toBeGreaterThan(0.05)
  })

  it('recovers a braking drift after counter-steering', () => {
    const initial = { angle: 0, vx: 160, vy: 0, yawRate: 0 }
    const drifting = run(
      initial,
      { steering: 0.75, throttle: 0, braking: true },
      32,
    )
    const recovered = run(
      drifting,
      { steering: -0.45, throttle: 0.45, braking: false },
      70,
    )

    expect(Math.abs(recovered.lateralSpeed)).toBeLessThan(
      Math.abs(drifting.lateralSpeed),
    )
    expect(Math.abs(recovered.yawRate)).toBeLessThan(
      Math.abs(drifting.yawRate),
    )
  })

  it('settles residual body slip promptly after steering release', () => {
    const initial = { angle: 0, vx: 170, vy: 0, yawRate: 0 }
    const cornering = run(
      initial,
      { steering: 0.75, throttle: 0.4, braking: false },
      30,
    )
    const released = run(
      cornering,
      { steering: 0, throttle: 0.4, braking: false },
      15,
    )

    expect(Math.abs(released.lateralSpeed)).toBeLessThan(0.8)
  })

  it('consumes stability tuning instead of baking in one handling feel', () => {
    const initial = { angle: 0, vx: 170, vy: 0, yawRate: 0 }
    const cornering = run(
      initial,
      { steering: 0.75, throttle: 0.4, braking: false },
      30,
    )
    const planted = run(
      cornering,
      { steering: 0, throttle: 0.4, braking: false },
      15,
    )
    const loose = run(
      cornering,
      { steering: 0, throttle: 0.4, braking: false },
      15,
      PARAMETERS,
      {
        ...VEHICLE_DYNAMICS_TUNING,
        stability: {
          ...VEHICLE_DYNAMICS_TUNING.stability,
          lateralDamping: 0.15,
        },
      },
    )

    expect(Math.abs(loose.lateralSpeed)).toBeGreaterThan(
      Math.abs(planted.lateralSpeed) * 1.8,
    )
  })

  it('uses mass and road grade in longitudinal acceleration', () => {
    const stopped = { angle: 0, vx: 0, vy: 0, yawRate: 0 }
    const light = stepVehicleDynamics(
      stopped,
      { steering: 0, throttle: 1, braking: false },
      { ...PARAMETERS, mass: 1_000 },
      FLAT,
      { deltaSeconds: 0.05 },
    )
    const heavy = stepVehicleDynamics(
      stopped,
      { steering: 0, throttle: 1, braking: false },
      { ...PARAMETERS, mass: 1_600 },
      FLAT,
      { deltaSeconds: 0.05 },
    )
    expect(light.speed).toBeGreaterThan(heavy.speed)

    const moving = { angle: 0, vx: 120, vy: 0, yawRate: 0 }
    const uphill = stepVehicleDynamics(
      moving,
      { steering: 0, throttle: 0, braking: false },
      PARAMETERS,
      { ...FLAT, grade: 0.15 },
      { deltaSeconds: 0.05 },
    )
    const flat = stepVehicleDynamics(
      moving,
      { steering: 0, throttle: 0, braking: false },
      PARAMETERS,
      FLAT,
      { deltaSeconds: 0.05 },
    )
    const downhill = stepVehicleDynamics(
      moving,
      { steering: 0, throttle: 0, braking: false },
      PARAMETERS,
      { ...FLAT, grade: -0.15 },
      { deltaSeconds: 0.05 },
    )

    expect(uphill.speed).toBeLessThan(flat.speed)
    expect(downhill.speed).toBeGreaterThan(flat.speed)
  })

  it('removes tire and drive authority while airborne', () => {
    const initial = { angle: 0, vx: 120, vy: 0, yawRate: 0.45 }
    const airborne = stepVehicleDynamics(
      initial,
      { steering: 1, throttle: 1, braking: true },
      PARAMETERS,
      { ...FLAT, contactLoad: 0 },
      { deltaSeconds: 0.05 },
    )
    const grounded = stepVehicleDynamics(
      initial,
      { steering: 1, throttle: 1, braking: true },
      PARAMETERS,
      FLAT,
      { deltaSeconds: 0.05 },
    )

    expect(airborne.yawRate).toBeCloseTo(initial.yawRate, 5)
    expect(airborne.speed).toBeCloseTo(initial.vx, 0)
    expect(Math.abs(grounded.speed - initial.vx)).toBeGreaterThan(2)
    expect(Math.abs(grounded.yawRate - initial.yawRate)).toBeGreaterThan(0.01)
  })

  it('derives physical uphill and downhill grades from bridge ramps', () => {
    const path = buildRoadPath(
      [
        { x: 0, y: 0, surface: 'street', structure: 'surface' },
        { x: 180, y: 0, surface: 'street', structure: 'overpass' },
        { x: 380, y: 0, surface: 'street', structure: 'overpass' },
        { x: 380, y: 180, surface: 'street', structure: 'surface' },
        { x: 0, y: 180, surface: 'street', structure: 'surface' },
        { x: 0, y: 0, surface: 'street', structure: 'surface' },
      ],
      EMPTY_TERRAIN,
    )
    const grades = path.points.map((_, index) =>
      path.roadSurface.gradeAt(index),
    )

    expect(Math.max(...grades)).toBeGreaterThan(0.02)
    expect(Math.min(...grades)).toBeLessThan(-0.02)
  })
})

// Optional dynamics inputs intentionally treat absence and explicit undefined alike.
it('preserves exact dynamics with a stable explicit-undefined parameter layout', () => {
  const stable: VehicleDynamicsParameters = { ...PARAMETERS, brakeStabilityScale: undefined,
    brakeCornerResponse: undefined, driftAssist: undefined, steeringReferenceSpeed: undefined,
    absoluteSpeedLimit: undefined, accelerationMultiplier: undefined, lowSpeedSteerAngle: undefined, safetySpeed: undefined }
  const initial = { angle: 0.15, vx: 130, vy: 8, yawRate: 0.25 }
  const controls = [{ steering: 0.65, throttle: 1, braking: false },
    { steering: -0.4, throttle: 0, braking: true }, { steering: 0, throttle: 0, braking: false }]
  for (const control of controls) {
    expect(run(initial, control, 90, stable)).toEqual(run(initial, control, 90, PARAMETERS))
  }
})
