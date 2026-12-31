import type { RandomSource } from '@/domain/race/randomSource'
import type { Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'

import type { RaceParticleKind, RaceParticle, SkidMark, RaceEffectsState, RaceEffectEvent } from './raceEffectsTypes'
export type { RaceParticleKind, RaceParticle, SkidMark, RaceEffectsState, RaceEffectEvent } from './raceEffectsTypes'

const MAX_PARTICLES = 180
// Reserve space for two tire marks and typical particle births per car.
// This is a capacity hint only. Events and boosts can still append more.
const EMISSION_HEADROOM_PER_CAR = 2
// Keep the previous history budget per tire, now with two rear contact tracks.
const MAX_SKIDS = 240
const EFFECT_SIZE = {
  blue: { dust: 0.92, smoke: 0.8, speed: 1, skid: 0.9, landing: 0.95 },
  red: { dust: 0.96, smoke: 1, speed: 1.3, skid: 1, landing: 0.9 },
  green: { dust: 1, smoke: 1.35, speed: 1, skid: 1.12, landing: 1 },
  yellow: { dust: 1.35, smoke: 1.04, speed: 1, skid: 1.1, landing: 1.3 },
} as const

export function createRaceEffectsState(): RaceEffectsState {
  return { particles: [], skids: [], previousTires: {} }
}

export function rearTirePoint(vehicle: Pick<RaceVehicle, 'x' | 'y' | 'angle'>, side: -1 | 1): Vector2 {
  const cosine = Math.cos(vehicle.angle)
  const sine = Math.sin(vehicle.angle)
  return { x: vehicle.x - cosine * 10 - sine * side * 7, y: vehicle.y - sine * 10 + cosine * side * 7 }
}

function particle(
  kind: RaceParticleKind,
  vehicle: RaceVehicle,
  random: RandomSource,
  life: number,
  size: number,
): RaceParticle {
  const a = random.next()
  const b = random.next()
  const side = a < 0.5 ? -1 : 1
  const cosine = Math.cos(vehicle.angle)
  const sine = Math.sin(vehicle.angle)
  const wind = kind === 'speed-line'
  const lateral = side * (15 + b * 10)
  const contact = rearTirePoint(vehicle, side)
  const spray = wind ? 0 : Math.min(22, 5 + vehicle.speed * 0.035 + vehicle.slip * 0.12) * side
  return {
    kind,
    x: wind ? vehicle.x - cosine * 2 - sine * lateral : contact.x,
    y: wind ? vehicle.y - sine * 2 + cosine * lateral : contact.y,
    vx: -vehicle.vx * (wind ? 0.32 : 0.14) - sine * spray + (wind ? 0 : (a - 0.5) * 12),
    vy: -vehicle.vy * (wind ? 0.32 : 0.14) + cosine * spray + (wind ? 0 : (b - 0.5) * 12),
    life,
    maxLife: life,
    size,
  }
}

// Common ground effects outlive their birth tick by dozens of snapshots.
// Keep each snapshot immutable without spreading every descriptor on every tick.
function moveParticle(item: RaceParticle, dt: number, life: number): RaceParticle {
  const x = item.x + item.vx * dt
  const y = item.y + item.vy * dt
  const { kind, vx, vy, maxLife, size, emissionId } = item
  if (item.vehicleId !== undefined || item.raised || item.drift || emissionId === undefined) {
    return { ...item, x, y, life }
  }
  return { kind, x, y, vx, vy, life, maxLife, size, emissionId }
}

function fadeSkid(item: SkidMark, life: number): SkidMark {
  const { start, end, maxLife, vehicleId, width } = item
  if (item.raised || vehicleId === undefined) return { ...item, life }
  return item.street
    ? { start, end, life, maxLife, vehicleId, street: true, width }
    : { start, end, life, maxLife, vehicleId, width }
}

export function advanceRaceEffects(
  state: RaceEffectsState,
  vehicles: readonly RaceVehicle[],
  events: readonly RaceEffectEvent[],
  deltaSeconds: number,
  { random, tick = 0, isRaised = () => false }: {
    random: RandomSource; tick?: number | undefined; isRaised?: ((vehicle: RaceVehicle) => boolean) | undefined
  },
): RaceEffectsState {
  const dt = Math.max(0, deltaSeconds)
  const reserve = vehicles.length * EMISSION_HEADROOM_PER_CAR
  const particles = new Array<RaceParticle>(state.particles.length + reserve)
  let particleCount = 0
  for (const item of state.particles) {
    const life = item.life - dt
    if (life > 0) particles[particleCount++] = moveParticle(item, dt, life)
  }
  particles.length = particleCount
  const skids = new Array<SkidMark>(state.skids.length + reserve)
  let skidCount = 0
  for (const item of state.skids) {
    const life = item.life - dt
    if (life > 0) skids[skidCount++] = fadeSkid(item, life)
  }
  skids.length = skidCount
  const previousTires: Record<string, readonly [Vector2, Vector2]> = {}

  const frame: EffectFrame = { events, dt, tick, random, isRaised }
  const output: EffectOutput = { particles, skids, previousTires }
  for (const vehicle of vehicles) emitVehicleEffects(state, vehicle, frame, output)

  emitEventEffects(events, vehicles, particles, isRaised)

  return finalizeEffects(output, state.nextEmissionId ?? 0)
}

function finalizeEffects({ particles, skids, previousTires }: EffectOutput, nextEmissionId: number): RaceEffectsState {
  // Only surviving births consume IDs, in their original emission order.
  if (particles.length > MAX_PARTICLES) particles.splice(0, particles.length - MAX_PARTICLES)
  if (skids.length > MAX_SKIDS) skids.splice(0, skids.length - MAX_SKIDS)
  for (let index = 0; index < particles.length; index++) {
    const item = particles[index]
    if (item && item.emissionId === undefined) particles[index] = { ...item, emissionId: nextEmissionId++ }
  }
  return {
    particles,
    skids,
    previousTires,
    nextEmissionId,
  }
}

interface EffectFrame {
  events: readonly RaceEffectEvent[]
  dt: number
  tick: number
  random: RandomSource
  isRaised: (vehicle: RaceVehicle) => boolean
}
interface EffectOutput {
  particles: RaceParticle[]
  skids: SkidMark[]
  previousTires: Record<string, readonly [Vector2, Vector2]>
}

function emitVehicleEffects(state: RaceEffectsState, vehicle: RaceVehicle, frame: EffectFrame, output: EffectOutput): void {
  const { tick, random, isRaised } = frame
  const { particles, skids, previousTires } = output
  const particleStart = particles.length
  const skidStart = skids.length
  const intensity = Math.min(1, vehicle.speed / 260 + vehicle.slip / 100)
  emitSurfaceParticles(vehicle, intensity, tick, random, particles)
  emitBoostTrail(vehicle, tick, particles)
  const tires = [rearTirePoint(vehicle, -1), rearTirePoint(vehicle, 1)] as const
  emitSkidMarks(state, vehicle, frame, skids, tires)
  if (vehicle.grounded) previousTires[vehicle.id] = tires
  markRaisedEmissions(vehicle, { particleStart, skidStart }, output, isRaised)
}

function emitSurfaceParticles(vehicle: RaceVehicle, intensity: number, tick: number, random: RandomSource, particles: RaceParticle[]): void {
  const size = EFFECT_SIZE[vehicle.car]
  const activeBoost = vehicle.driftBoost?.phase === 'active'
  if (vehicle.grounded && vehicle.speed > 50 && (vehicle.currentSurface === 'dirt' || vehicle.currentSurface === 'grass') && random.next() < 0.62) {
    particles.push(particle(vehicle.currentSurface, vehicle, random,
      vehicle.currentSurface === 'grass' ? 0.48 : 0.62,
      (vehicle.currentSurface === 'grass' ? 2.2 : 3.5) * size.dust * (0.6 + 0.4 * intensity)))
  }
  if (vehicle.grounded && vehicle.currentSurface === 'ice' && vehicle.speed > 65 &&
      (vehicle.braking || vehicle.slip > 14) && random.next() < 0.55) {
    particles.push(particle('ice', vehicle, random, 0.42, 2 + intensity))
  }
  emitTireSmoke(vehicle, intensity, tick, random, particles)
  if (vehicle.player && vehicle.speed > 215 && random.next() < 0.45) {
    const windIntensity = Math.min(1, (vehicle.speed - 215) / 150 + (activeBoost ? 0.25 : 0))
    particles.push(particle('speed-line', vehicle, random, 0.18 + 0.06 * windIntensity,
      (0.6 + 0.65 * windIntensity) * size.speed))
  }
}

/** Cosmetic trail for the existing player boost, without consuming race RNG. */
function emitBoostTrail(vehicle: RaceVehicle, tick: number, particles: RaceParticle[]): void {
  if (!vehicle.player || vehicle.finishedAt !== null || vehicle.driftBoost?.phase !== 'active' || tick % 6 !== 0) return
  const cosine = Math.cos(vehicle.angle), sine = Math.sin(vehicle.angle)
  const side = tick % 12 === 0 ? -1 : 1
  const x = vehicle.x - cosine * 19 - sine * side * 5
  const y = vehicle.y - sine * 19 + cosine * side * 5
  const vx = -vehicle.vx * .18 - cosine * 22
  const vy = -vehicle.vy * .18 - sine * 22
  particles.push({ kind: 'exhaust', x, y, vx, vy, life: .32, maxLife: .32, size: 2.4 })
  particles.push({ kind: 'spark', x, y, vx: vx - cosine * 35 - sine * side * 12,
    vy: vy - sine * 35 + cosine * side * 12, life: .18, maxLife: .18, size: 1.4 })
}

function hasTireSmokeSpeed(vehicle: RaceVehicle): boolean {
  return vehicle.grounded && vehicle.speed > 70
}

/** Local and Nearby use the same asphalt braking and sliding smoke eligibility. */
export function canEmitAsphaltTireSmoke(vehicle: RaceVehicle): boolean {
  return hasTireSmokeSpeed(vehicle) && vehicle.currentSurface === 'street' && (vehicle.braking || vehicle.slip > 24)
}

export function canDrawSkidMarks(vehicle: RaceVehicle): boolean {
  const threshold = vehicle.currentSurface === 'ice' ? 17 : vehicle.currentSurface === 'dirt' ? 30 : 42
  return vehicle.grounded && vehicle.speed > 58 && vehicle.currentSurface !== 'grass' &&
    (vehicle.braking || vehicle.slip > threshold)
}

function emitTireSmoke(
  vehicle: RaceVehicle, intensity: number, tick: number, random: RandomSource,
  particles: RaceParticle[],
): void {
  const size = EFFECT_SIZE[vehicle.car]
  if (hasTireSmokeSpeed(vehicle) && vehicle.braking) {
    // Preserve the existing random draws for braking on non-asphalt surfaces.
    const smoke = particle('tire-smoke', vehicle, random, 0.38, 3.5 * size.smoke * intensity)
    if (canEmitAsphaltTireSmoke(vehicle)) particles.push({ ...smoke, vehicleId: vehicle.id })
  } else if (canEmitAsphaltTireSmoke(vehicle) && tick % 4 === 0) {
    const visualRandom = { next: () => ((tick * 17 + vehicle.pathIndex * 13) % 19) / 19 }
    const smoke = particle('tire-smoke', vehicle, visualRandom, 0.38, 3 * size.smoke * intensity)
    particles.push({ ...smoke, vehicleId: vehicle.id, drift: true })
  }
}

function emitSkidMarks(
  state: RaceEffectsState, vehicle: RaceVehicle, { events, dt }: EffectFrame,
  skids: SkidMark[], tires: readonly [Vector2, Vector2],
): void {
  const recovered = events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === vehicle.id)
  if (recovered || !canDrawSkidMarks(vehicle)) return
  for (const index of [0, 1] as const) {
    const tire = tires[index]
    const from = state.previousTires[vehicle.id]?.[index] ?? { x: tire.x - vehicle.vx * dt, y: tire.y - vehicle.vy * dt }
    if (Math.hypot(tire.x - from.x, tire.y - from.y) > vehicle.speed * dt + 12) continue
    skids.push({ start: from, end: tire, life: 2.2, maxLife: 2.2, vehicleId: vehicle.id,
      ...(vehicle.currentSurface === 'street' ? { street: true as const } : {}),
      width: (vehicle.currentSurface === 'ice' ? 1 : 1.8) * EFFECT_SIZE[vehicle.car].skid })
  }
}

function markRaisedEmissions(
  vehicle: RaceVehicle, { particleStart, skidStart }: { particleStart: number; skidStart: number },
  { particles, skids }: EffectOutput, isRaised: (vehicle: RaceVehicle) => boolean,
): void {
  if (particles.length === particleStart && skids.length === skidStart || !isRaised(vehicle)) return
  for (let index = particleStart; index < particles.length; index++) {
    const item = particles[index]
    if (item) particles[index] = { ...item, raised: true }
  }
  for (let index = skidStart; index < skids.length; index++) {
    const item = skids[index]
    if (item) skids[index] = { ...item, raised: true }
  }
}

function emitEventEffects(
  events: readonly RaceEffectEvent[], vehicles: readonly RaceVehicle[], particles: RaceParticle[],
  isRaised: (vehicle: RaceVehicle) => boolean,
): void {
  for (const event of events) {
    emitWaterEvent(event, vehicles, particles)
    emitJumpEvent(event, vehicles, particles)
    emitLandingEvent(event, vehicles, particles, isRaised)
  }
}

function emitWaterEvent(event: RaceEffectEvent, vehicles: readonly RaceVehicle[], particles: RaceParticle[]): void {
  if (event.reason !== 'water' || (event.type !== 'vehicle-recovered' && event.type !== 'race-finished')) return
  const vehicle = vehicles.find(candidate => event.vehicleId ? candidate.id === event.vehicleId : candidate.player)
  const x = event.x ?? vehicle?.x
  const y = event.y ?? vehicle?.y
  if (x === undefined || y === undefined) return
  for (let index = 0; index < 8; index++) {
    const angle = index * Math.PI / 4
    particles.push({ kind: 'water', x, y, vx: Math.cos(angle) * 32, vy: Math.sin(angle) * 32,
      life: 0.28, maxLife: 0.28, size: 2.1 })
  }
  particles.push({ kind: 'water-ripple', x, y, vx: 0, vy: 0, life: .65, maxLife: .65, size: 5 })
}

function emitJumpEvent(event: RaceEffectEvent, vehicles: readonly RaceVehicle[], particles: RaceParticle[]): void {
  if (event.type !== 'vehicle-jumped') return
  const vehicle = vehicles.find(candidate => candidate.id === event.vehicleId)
  if (!vehicle) return
  const cosine = Math.cos(vehicle.angle)
  const sine = Math.sin(vehicle.angle)
  for (const side of [-1, 1]) for (let index = 0; index < 3; index++) {
    const life = 0.16 + index * 0.035
    particles.push({ kind: 'jump-launch', raised: true,
      x: (event.x ?? vehicle.x) - cosine * (8 + index * 3) - side * sine * 7,
      y: (event.y ?? vehicle.y) - sine * (8 + index * 3) + side * cosine * 7,
      vx: -cosine * (22 + index * 9) - side * sine * 20,
      vy: -sine * (22 + index * 9) + side * cosine * 20,
      life, maxLife: life, size: 1.5 + index * 0.4 })
  }
}

function emitLandingEvent(
  event: RaceEffectEvent, vehicles: readonly RaceVehicle[], particles: RaceParticle[],
  isRaised: (vehicle: RaceVehicle) => boolean,
): void {
  if (event.type !== 'vehicle-landed') return
  const vehicle = vehicles.find(candidate => candidate.id === event.vehicleId)
  if (!vehicle) return
  const strength = event.jump ? Math.max(0.4, event.strength ?? 0) : event.strength ?? 0
  const raised = isRaised(vehicle)
  const cosine = Math.cos(vehicle.angle)
  const sine = Math.sin(vehicle.angle)
  const kind = vehicle.currentSurface === 'street' ? 'landing-dust' : vehicle.currentSurface
  emitLandingParticles(event, vehicle, particles, { strength, raised, cosine, sine, kind })
}

function emitLandingParticles(
  event: RaceEffectEvent,
  vehicle: RaceVehicle,
  particles: RaceParticle[],
  landing: { strength: number; raised: boolean; cosine: number; sine: number; kind: RaceParticle['kind'] },
): void {
  const { strength, raised, cosine, sine, kind } = landing
  for (const side of [-1, 1]) for (const axle of [-1, 1]) {
    const count = event.jump ? 3 : 1
    for (let index = 0; index < count; index++) {
      const life = 0.18 + strength * 0.14 + index * 0.08
      particles.push({ kind, ...(raised ? { raised: true as const } : {}),
        x: vehicle.x + axle * cosine * 10 - side * sine * 7,
        y: vehicle.y + axle * sine * 10 + side * cosine * 7,
        vx: -vehicle.vx * 0.04 - side * sine * (28 + index * 16) * strength,
        vy: -vehicle.vy * 0.04 + side * cosine * (28 + index * 16) * strength,
        life, maxLife: life, size: (1.6 + strength * 2.4 + index * 0.55) * EFFECT_SIZE[vehicle.car].landing })
    }
  }
}
