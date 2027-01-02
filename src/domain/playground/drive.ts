import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS, type PlayerPhysicsOverride } from '@/domain/race/vehiclePhysicsConfig'
import { type RaceStep, type RaceStepResult, stepRace } from '@/domain/race/raceEngine'
import { manualRecoveryTicksRemaining, type RaceState, type RaceVehicle } from '@/domain/race/raceState'

// A quarter second at rest at 60 Hz keeps quick brake taps and drift gestures forward.
const HOLD_TICKS = 15
const STOP_SPEED = 1
const REVERSE_GEAR = { speed: 0.2, acceleration: 0.65 }

function reverseGear(state: RaceState, player: RaceVehicle): PlayerPhysicsOverride {
  const car = state.playerPhysics?.car ?? CAR_PHYSICS_SPECS[player.car]
  const max = car.max * REVERSE_GEAR.speed
  return {
    car: { ...car, max, looseSafetySpeed: max, accel: car.accel * REVERSE_GEAR.acceleration },
    terrain: state.playerPhysics?.terrain ?? VEHICLE_TERRAIN_PHYSICS_SPECS[player.car],
  }
}

/** Integrate in the direction of travel. The rendered chassis and the camera
 * keep facing forward. Recovery already provides a fresh world-space pose. */
function restoreChassis(frame: RaceStepResult, previous: RaceState, recovered: boolean): RaceStepResult {
  const { playerPhysics: _gear, ...state } = frame.state
  const original = previous.playerPhysics ? { ...state, playerPhysics: previous.playerPhysics } : state
  if (recovered) return { ...frame, state: original }
  const vehicles = state.vehicles.map(car => car.player ? { ...car, angle: car.angle - Math.PI } : car)
  const cameraHints = { ...state.cameraHints, roadAngle: previous.cameraHints.roadAngle,
    followingOppositeTravel: previous.cameraHints.followingOppositeTravel ?? false, directionChangeSeconds: 0 }
  return { ...frame, state: { ...original, vehicles, cameraHints } }
}

/** Per-attempt gear selection. Playground and the Arcade verifier keep their standard race step. */
export function createPlaygroundDrive(advance: RaceStep = stepRace) {
  let held = 0
  let gear: PlayerPhysicsOverride | undefined
  function reset() {
    held = 0
    gear = undefined
  }

  function selectGear(state: RaceState, player: RaceVehicle, braking: boolean) {
    if (manualRecoveryTicksRemaining(player, state.tick) > 0) return reset()
    const stopped = player.grounded && player.speed <= STOP_SPEED
    if (gear) {
      if (!braking && stopped) reset()
      return
    }
    held = braking && stopped ? held + 1 : 0
    if (held >= HOLD_TICKS) gear = reverseGear(state, player)
  }

  const step: RaceStep = (state, input, dt, random, observe) => {
    if (state.paused || state.phase !== 'running' || dt <= 0) return { state, events: [] }
    const player = state.vehicles.find(car => car.player)
    if (player) selectGear(state, player, input.braking)
    if (!player || !gear) return advance(state, input, dt, random, observe)
    const vehicles = state.vehicles.map(car => car === player ? { ...car, angle: car.angle + Math.PI } : car)
    const pedals = { steering: -input.steering, throttle: Number(input.braking), braking: !input.braking }
    const frame = advance({ ...state, vehicles, playerPhysics: gear }, pedals, dt, random, observe)
    const recovered = frame.events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === player.id)
    if (recovered) reset()
    return restoreChassis(frame, state, recovered)
  }
  return { step, reset }
}
