import type { Vector2 } from '@/domain/model'
import { createPlaygroundDrive } from '@/domain/playground/drive'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { stepVehicle } from '@/domain/race/vehiclePhysics'
import { constrainArenaPosition, type partyLayout } from './arena'

type Layout = ReturnType<typeof partyLayout>
const PARK = { speed: 0, vx: 0, vy: 0, yawRate: 0, slip: 0, braking: false, brakePressure: 0 }
const CARRIER_ASSIST = { multiplier: 1.08, ceiling: 400 }

function project(state: RaceState, player: RaceVehicle, dt: number): RaceState {
  return { ...state, elapsed: state.elapsed + dt, tick: state.tick + Number(dt > 0), vehicles: [player],
    cameraHints: { target: { x: player.x, y: player.y }, roadAngle: player.angle, speed: player.speed, shake: 0, upcomingCurve: 0 } }
}

function slide(player: RaceVehicle, position: Vector2) {
  if (player.x === position.x && player.y === position.y) return player
  const vx = player.x === position.x ? player.vx : 0
  const vy = player.y === position.y ? player.vy : 0
  return { ...player, x: position.x, y: position.y, vx, vy, speed: Math.hypot(vx, vy) }
}

/** Flat free drive. No timing gates, route recovery, AI, or lap finish. */
export class PartyDrive {
  private readonly drive = createPlaygroundDrive((state, input, dt) => {
    const car = state.vehicles[0]
    if (!car || !this.surface) throw new Error('Party car not ready')
    const next = stepVehicle(car, input, this.surface, dt, {
      playerPhysics: state.playerPhysics, speedAssist: this.carrying && !state.playerPhysics ? CARRIER_ASSIST : undefined,
    })
    const player = slide(next, constrainArenaPosition(this.layout, car, next))
    return { state: project(state, player, dt), events: [] }
  })
  private surface?: ReturnType<typeof getVehicleStepContext>
  carrying = false
  parked = false

  constructor(private readonly layout: Layout) {}

  initialize(state: RaceState, gridSlot: number) {
    const spawn = this.layout.spawns[gridSlot]
    const player = state.vehicles.find(car => car.player)
    if (!spawn || !player) throw new Error('Party spawn missing')
    const car = { ...player, ...spawn, ...PARK, gridApproach: false, z: 0, currentSurface: 'street' as const }
    this.surface = { ...getVehicleStepContext(state.path, car), onRoad: true, onCurb: false,
      surface: 'street', grade: 0, surfaceHeight: 0, structureRunId: null }
    return project(state, car, 0)
  }

  readonly step: RaceStep = (state, input, dt, random) => {
    const car = state.vehicles[0]
    if (this.parked && car) {
      this.drive.reset()
      return { state: project(state, { ...car, ...PARK }, dt), events: [] }
    }
    return this.drive.step(state, input, dt, random)
  }
}
