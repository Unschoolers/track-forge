import type { Vector2 } from '@/domain/model'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import type { WorldBounds } from './environments/groundTexture'
import { coneContact, type ConeCar } from './coneContact'

export type PlaceCone = (position: Vector2, rotation: number) => void

interface ConeSite extends Vector2 {
  readonly rotation: number
  slot: number
  settled?: boolean
  hit?: ConeImpact | undefined
}

export interface ConeImpact {
  readonly origin: Vector2
  readonly rotation: number
  readonly time: number
  readonly vx: number
  readonly vy: number
  readonly strength: number
  readonly spin: number
}

export interface ConePainter {
  stand(slot: number, position: Vector2, rotation: number): void
  move(slot: number, impact: ConeImpact, age: number): void
  trim(count: number): void
  destroy(): void
}

// A cell is wider than a chassis. Only query cells at the swept car footprint.
const CELL = 128
const CELL_ROW = 262144 // unique across the ±10,000,000 world coordinate range
const REACH = 36
const SWEEP_STEP = 6
const MAX_SWEEP = 48
const PADDING = 160
const RESET_MARGIN = 104 // 84 units of maximum travel, plus the cone and shadow
const HIT_INTERVAL = 0.075
export const CONE_SETTLE_SECONDS = 0.84
const cell = (position: number) => Math.floor(position / CELL)

function contains(bounds: WorldBounds, point: Vector2, margin: number): boolean {
  return point.x >= bounds.left - margin && point.x <= bounds.right + margin &&
    point.y >= bounds.top - margin && point.y <= bounds.bottom + margin
}

function needsWindow(window: WorldBounds | undefined, view: WorldBounds): boolean {
  return !window || view.left < window.left || view.right > window.right ||
    view.top < window.top || view.bottom > window.bottom
}

function betweenCars(before: RaceVehicle, car: RaceVehicle, ratio: number): ConeCar {
  const turn = car.angle - before.angle
  return {
    car: car.car, x: before.x + (car.x - before.x) * ratio, y: before.y + (car.y - before.y) * ratio,
    angle: before.angle + Math.atan2(Math.sin(turn), Math.cos(turn)) * ratio,
    vx: car.vx, vy: car.vy, yawRate: car.yawRate, z: car.z, grounded: true, structureRunId: null,
  }
}

function sweptContact(before: RaceVehicle, car: RaceVehicle, site: ConeSite, steps: number) {
  const reach = REACH + steps * SWEEP_STEP
  if (Math.abs(site.x - car.x) > reach || Math.abs(site.y - car.y) > reach) return undefined
  for (let i = 1; i < steps; i++) {
    const hit = coneContact(betweenCars(before, car, i / steps), site)
    if (hit) return hit
  }
  return coneContact(car, site)
}

/** Owns only transient display state. Car poses, course boundaries and clocks are read-only. */
export class CourseCones {
  private readonly cells = new Map<number, ConeSite[]>()
  private readonly displayed: ConeSite[] = []
  private readonly displaced: ConeSite[] = []
  private window?: WorldBounds
  private previous: readonly RaceVehicle[] = []
  private nextCue = 0
  private recovery: number | undefined

  constructor(private readonly painter: ConePainter, private readonly onHit?: (strength: number) => void) {}

  readonly place: PlaceCone = ({ x, y }, rotation) => {
    const key = cell(y) * CELL_ROW + cell(x)
    const site = { x, y, rotation, slot: -1 }
    const bucket = this.cells.get(key)
    if (bucket) bucket.push(site)
    else this.cells.set(key, [site])
  }

  private show(site: ConeSite, time: number): void {
    if (site.hit) this.painter.move(site.slot, site.hit, time - site.hit.time)
    else this.painter.stand(site.slot, site, site.rotation)
  }

  private refreshWindow(view: WorldBounds, time: number): void {
    const window = { left: view.left - PADDING, right: view.right + PADDING,
      top: view.top - PADDING, bottom: view.bottom + PADDING }
    this.window = window
    for (const site of this.displayed) site.slot = -1
    this.displayed.length = 0
    for (let y = cell(window.top); y <= cell(window.bottom); y++) {
      for (let x = cell(window.left); x <= cell(window.right); x++) {
        const bucket = this.cells.get(y * CELL_ROW + x)
        if (bucket) this.bindBucket(bucket, window, time)
      }
    }
    this.painter.trim(this.displayed.length)
  }

  private bindBucket(bucket: ConeSite[], window: WorldBounds, time: number): void {
    for (const site of bucket) {
      if (!contains(window, site, 0)) continue
      site.slot = this.displayed.length
      this.displayed.push(site)
      this.show(site, time)
    }
  }

  private strikeBucket(bucket: ConeSite[], car: RaceVehicle, before: RaceVehicle, time: number, steps: number): void {
    for (const site of bucket) {
      if (site.slot < 0 || site.hit) continue
      const hit = sweptContact(before, car, site, steps)
      if (!hit) continue
      const torque = (site.x - car.x) * hit.vy - (site.y - car.y) * hit.vx
      const spin = Math.sign(torque || 1) * (1 + hit.strength * Math.PI)
      site.hit = { ...hit, spin, origin: { x: site.x, y: site.y }, rotation: site.rotation, time }
      this.displaced.push(site)
      if (car.player && time >= this.nextCue) {
        this.onHit?.(hit.strength)
        this.nextCue = time + HIT_INTERVAL
      }
    }
  }

  private sweep(car: RaceVehicle, before: RaceVehicle, time: number): void {
    if (!car.grounded || car.structureRunId !== null || car.finishedAt !== null) return
    const distance = Math.hypot(car.x - before.x, car.y - before.y)
    if (distance > MAX_SWEEP) return
    const steps = before.grounded && before.structureRunId === null ? Math.ceil(distance / SWEEP_STEP) : 1
    const reach = REACH + distance
    for (let y = cell(car.y - reach); y <= cell(car.y + reach); y++) {
      for (let x = cell(car.x - reach); x <= cell(car.x + reach); x++) {
        const bucket = this.cells.get(y * CELL_ROW + x)
        if (bucket) this.strikeBucket(bucket, car, before, time, steps)
      }
    }
  }

  private animate(view: WorldBounds, time: number): void {
    let kept = 0
    for (const site of this.displaced) {
      const hit = site.hit
      if (!hit) continue
      if (site.slot < 0 || !contains(view, site, RESET_MARGIN)) {
        site.hit = undefined
        site.settled = false
        if (site.slot >= 0) this.painter.stand(site.slot, site, site.rotation)
        continue
      }
      this.displaced[kept++] = site
      if (site.settled) continue
      const age = time - hit.time
      this.painter.move(site.slot, hit, age)
      site.settled = age >= CONE_SETTLE_SECONDS
    }
    this.displaced.length = kept
  }

  private checkCars(vehicles: readonly RaceVehicle[], view: WorldBounds, elapsed: number, recovery?: number): void {
    for (let i = 0; i < vehicles.length; i++) {
      const car = vehicles[i]
      if (!car || !contains(view, car, REACH)) continue
      if (car.player && recovery !== this.recovery) continue
      const old = this.previous[i]
      this.sweep(car, old?.id === car.id ? old : car, elapsed)
    }
  }

  render(race: Pick<RaceState, 'vehicles' | 'phase' | 'elapsed' | 'paused'>, view: WorldBounds, recovery?: number): void {
    const { vehicles, elapsed } = race
    if (!Number.isFinite(view.left + view.right + view.top + view.bottom)) return
    if (needsWindow(this.window, view)) this.refreshWindow(view, elapsed)
    if (race.phase === 'running' && !race.paused) this.checkCars(vehicles, view, elapsed, recovery)
    this.previous = vehicles
    this.recovery = recovery
    this.animate(view, elapsed)
  }

  destroy(): void {
    this.painter.destroy()
    this.cells.clear()
    this.displayed.length = this.displaced.length = 0
    this.previous = []
  }
}
