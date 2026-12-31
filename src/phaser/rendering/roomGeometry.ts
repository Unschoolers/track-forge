import { TAU } from '@/domain/config'
import { HOIST_OFFSET } from '@/presentation/environments/kidsRoom/blockStreets'
import { COACH_LENGTH, type Motion, type RoomPlan, type Subject } from '@/presentation/environments/kidsRoom/roomAtlas'
import { ProjectedGeometry } from './projectedGeometry'

const HALF = .5
const UNIT = 100
const SIZE = { local: .85, distance: .65, board: 170, train: 90, wall: 50 }
const TIMING = { spin: 940, float: 2900, lights: 1930, flap: 2700, nod: 780, wink: 4150, job: 6800, smoke: 1310 }
const SWAY = { cloth: .046, breeze: 1.6, fold: .14, curl: .48, fan: 3.2, stagger: .19, bob: 2.7, spin: .72 }
const CRANE = { shadowX: 11, shadowY: 13, base: -.26, swing: .21, local: .51, loadX: 16, loadY: 29, reach: 508, rear: 115, top: 259, foot: 135 }
const GAZE = { closed: .06, glance: .45, orbit: 30, glow: .49, min: .1, shift: 7 }
const ART = { slope: -.31, incline: .35, shift: 9, slide: 1.2, crease: .67 }
const TRAIN = { y: 33, scale: .46, road: 1.08, length: 94, full: 157, short: 89, front: 42, slack: 6, speed: 98, min: 2800, local: 4400 }
const STEAM = { piston: 2.1, crank: 3.4, drift: 19, rise: 22, noise: 3.8, radius: .82 }
const SIGNAL = { start: -.31, arc: 1.1, center: 9, threshold: .52, flash: .7, inset: 20 }
const RIGHT_TOP = 2
const RIGHT_BOTTOM = 3
type Layer = RoomPlan['panels'][number]
interface Part {
  x: number; y: number; rise: number
  motion: Layer['motion']; angle: Layer['angle']; scale: Layer['scale']
  slot: number[]; hw: number; hh: number; beat: number
}
interface Carriage { scale: number; shift: number; travel: number; y: number; period: number; signal: number }

function rollingStock(site: Subject): Carriage | undefined {
  const local = !('action' in site)
  if (local ? site.feature !== 'toy-depot' : site.action !== 'express') return
  const length = local ? TRAIN.length : site.length
  const rear = !local && length >= COACH_LENGTH ? TRAIN.full : TRAIN.short
  const scale = local ? TRAIN.scale : Math.min(TRAIN.road, length / SIZE.board)
  const shift = (rear - TRAIN.front) * scale * HALF
  const travel = (length - (rear + TRAIN.front + TRAIN.slack) * scale) * HALF
  return { scale, shift, travel, signal: local ? 0 : length * HALF - SIGNAL.inset, y: local ? TRAIN.y : 0, period: local ? TRAIN.local : Math.max(TRAIN.min, travel / TRAIN.speed * TAU * MS) }
}
const MS = 1000

export function roomBounds(site: Subject) {
  const { x, y } = site
  if ('action' in site && site.action === 'gantry') {
    return { left: x - CRANE.rear, top: y - CRANE.top, right: x + CRANE.reach, bottom: y + CRANE.foot }
  }
  if ('action' in site && site.action === 'express') {
    const reach = site.length * HALF + SIZE.train
    return { left: x - reach, top: y - SIZE.train, right: x + reach, bottom: y + SIZE.train }
  }
  const reach = 'action' in site ? SIZE.board : site.size * SIZE.local
  return { left: x - reach, top: y - reach, right: x + reach, bottom: y + reach }
}

function at(p: Part, pose = 0): number {
  const slot = p.slot[pose]
  if (slot === undefined) throw new Error('Missing toy pose')
  return slot
}

export class RoomGeometry extends ProjectedGeometry {
  readonly x: number
  readonly y: number
  readonly scale: number
  private readonly radiusSq: number
  private readonly cos: number
  private readonly sin: number
  private readonly parts: Part[]
  private readonly train: Carriage | undefined
  private readonly rise: number
  private readonly bounds: ReturnType<typeof roomBounds>
  private readonly phase: number
  private drive = 0
  private travel = 0
  private direction = 0

  constructor(site: Subject, plan: RoomPlan) {
    super()
    this.x = site.x
    this.y = site.y
    this.scale = 'action' in site ? (site.action === 'eyes' || site.action === 'express' ? 1 : site.length) : site.size / UNIT
    this.bounds = roomBounds(site)
    const radius = 'action' in site ? SIZE.board : site.size * SIZE.distance
    this.radiusSq = radius * radius
    this.phase = site.phase
    this.cos = Math.cos(site.angle)
    this.sin = Math.sin(site.angle)
    this.train = rollingStock(site)
    this.rise = plan.rise
    for (const wall of plan.walls) this.build(wall)
    // Construct a single object shape across all panel types during window changes.
    this.parts = plan.panels.map(part => ({
      x: part.x, y: part.y, rise: part.rise, motion: part.motion, angle: part.angle, scale: part.scale,
      beat: part.phase ?? 0, hw: part.w * HALF, hh: part.h * HALF, slot: part.frames.map(frame => this.quad(frame)),
    }))
  }

  private build({ bounds: { x, y, w, h }, frame }: RoomPlan['walls'][number]): void {
    const a = { x, y }, b = { x: x + w, y }, c = { x: x + w, y: y + h }, d = { x, y: y + h }
    const across = { ...frame, w: frame.w * Math.min(1, w / SIZE.wall) }
    const down = { ...frame, w: frame.w * Math.min(1, h / SIZE.wall) }
    this.addFace(a, b, across)
    this.addFace(b, c, down)
    this.addFace(c, d, across)
    this.addFace(d, a, down)
  }

  footprint() { return this.bounds }

  private clock(time: number, period: number) { return TAU * (time / period + this.phase) }

  private turn(p: Part, x: number, y: number, angle: number, frame = 0): void {
    const c = Math.cos(angle), s = Math.sin(angle), i = at(p, frame)
    const w = p.hw * c, v = p.hw * s, a = p.hh * s, b = p.hh * c
    this.point(i, 0, x - w + a, y - v - b)
    this.point(i, 1, x - w - a, y - v + b)
    this.point(i, RIGHT_TOP, x + w + a, y + v - b)
    this.point(i, RIGHT_BOTTOM, x + w - a, y + v + b)
    this.show(i)
  }

  private machine(p: Part, x: number, y: number, time: number): void {
    const sweep = Math.sin(this.clock(time, TIMING.job))
    if (p.angle !== undefined) {
      this.turn(p, x, y, p.angle + CRANE.local * sweep)
      return
    }
    const angle = CRANE.base + CRANE.swing * sweep
    const load = p.motion === 'cargo'
    const distance = load ? HOIST_OFFSET : p.x
    const cx = x - p.x + distance * Math.cos(angle)
    const cy = y - p.y + distance * Math.sin(angle)
    if (load) this.panel(at(p), cx + CRANE.loadX, cy + CRANE.loadY + SWAY.bob * sweep, p.hw, p.hh)
    else if (p.motion === 'shade') this.turn(p, cx + CRANE.shadowX, cy + CRANE.shadowY, angle)
    else this.turn(p, cx, cy, angle)
  }

  private wheels(p: Part, train: Carriage, x: number, y: number, time: number): void {
    const { scale, shift } = train
    let cx = x - p.x + shift + this.travel + p.x * scale
    let cy = y - p.y + train.y + p.y * scale
    let zoom = scale
    if (p.motion === 'rod') {
      const angle = this.travel / STEAM.crank
      cx += STEAM.piston * scale * Math.sin(angle)
      cy += scale * Math.cos(angle)
    }
    if (p.motion === 'steam') {
      const age = (time / TIMING.smoke + this.phase + p.beat) % 1
      cx -= scale * age * STEAM.drift * this.direction
      cy -= scale * (age * STEAM.rise + STEAM.noise * Math.sin(TAU * age))
      zoom *= STEAM.radius * Math.sin(age * Math.PI)
    }
    this.panel(at(p), cx, cy, p.hw * zoom, p.hh * zoom)
  }

  private dust(p: Part, x: number, y: number, time: number): void {
    const scale = p.scale ?? 1
    const a = this.clock(time, TIMING.float) + p.beat * TAU
    if (p.motion === 'bubble') {
      const age = a / TAU % 1
      this.panel(at(p), x + GAZE.orbit * Math.cos(p.beat * TAU) + GAZE.shift * Math.sin(a),
        y + GAZE.shift - age * UNIT * HALF, p.hw * (GAZE.glow + p.beat * HALF) * Math.sin(age * Math.PI))
    } else {
      const radius = (GAZE.orbit + GAZE.shift * Math.sin(a)) * scale
      this.panel(at(p), x + radius * Math.cos(a), y + radius * Math.sin(a), p.hw * scale * (GAZE.glow + SWAY.fold * Math.sin(a)))
    }
  }

  private blink(p: Part, x: number, y: number, time: number): void {
    const clock = this.clock(time, TIMING.wink)
    const gaze = Math.sin(clock)
    const pose = gaze < -GAZE.glance ? 0 : gaze > GAZE.glance ? RIGHT_TOP : 1
    const blink = Math.min(1, GAZE.min + (1 + Math.cos(clock)) / GAZE.closed)
    const hw = p.hw * (p.scale ?? 1)
    this.panel(at(p, pose), x, y, hw, hw * blink)
  }

  private desk(p: Part, x: number, y: number, time: number): void {
    const t = Math.sin(this.clock(time, TIMING.flap))
    if (p.motion === 'page') {
      this.turn(p, x, y - ART.slide * t, (p.angle ?? 0) + SWAY.fold * t)
      return
    }
    this.turn(p, x + t * ART.shift, y + ART.slide * t, (p.angle ?? 0) + ART.slope + ART.incline * t, t < 0 ? 0 : 1)
  }

  private lit(p: Part, x: number, y: number, time: number): void {
    x += this.train?.signal ?? 0
    if (p.motion === 'gate') {
      const angle = -Math.PI * HALF + Math.sign(x) * (SIGNAL.start + SIGNAL.arc * this.drive)
      this.turn(p, x + SIGNAL.center * Math.cos(angle), y + SIGNAL.center * Math.sin(angle), angle)
      return
    }
    const lit = this.train ? this.drive > SIGNAL.threshold : Math.sin(this.clock(time, TIMING.lights) + p.beat) > 0
    const size = this.train || lit ? p.hw : p.hw * SIGNAL.flash
    this.panel(at(p, lit ? 1 : 0), x, y, size)
  }

  private pose(p: Part, x: number, y: number, time: number): void {
    const motion: Motion | undefined = p.motion
    if (motion === 'arm' || motion === 'cargo' || motion === 'shade') this.machine(p, x, y, time)
    else if (motion === 'eyes') this.blink(p, x, y, time)
    else if (motion === 'bubble' || motion === 'star') this.dust(p, x, y, time)
    else if (motion === 'pencil' || motion === 'page') this.desk(p, x, y, time)
    else if (motion === 'gate' || motion === 'lamp') this.lit(p, x, y, time)
    else this.furniture(p, x, y, time)
  }

  private furniture(p: Part, x: number, y: number, time: number): void {
    if (p.motion === 'spin') {
      const angle = this.clock(time, TIMING.spin)
      this.rotatedPanel(at(p), x, y, p.hw * Math.cos(angle), p.hw * Math.sin(angle))
      return
    }
    if (p.motion === 'wave') y += SWAY.fan * Math.sin(this.clock(time, TIMING.nod) + p.beat * TAU * SWAY.stagger)
    if (p.motion === 'drape') y += SWAY.breeze * Math.sin(this.clock(time, TIMING.lights))
    const billow = p.motion === 'fabric' ? SWAY.cloth * Math.sin(this.clock(time, TIMING.flap)) : 0
    this.panel(at(p), x, y, p.hw * (1 - billow * HALF), p.hh * (1 + billow))
  }

  project(cameraX: number, cameraY: number, time: number): void {
    const x = this.x - cameraX, y = this.y - cameraY
    const ratio = 1 / Math.sqrt(x * x + y * y + this.radiusSq)
    const dx = (x * this.cos + y * this.sin) * ratio, dy = (y * this.cos - x * this.sin) * ratio
    const train = this.train
    if (train) {
      const a = this.clock(time, train.period)
      this.drive = Math.sin(a)
      this.direction = Math.cos(a)
      this.travel = this.drive * train.travel
    }
    this.begin()
    if (this.rise) this.sides(dx * this.rise, dy * this.rise)
    for (const p of this.parts) {
      const vehicle = train && moving(p.motion)
      const lift = p.rise * (vehicle ? train.scale : 1)
      const px = p.x + dx * lift, py = p.y + dy * lift
      if (vehicle) this.wheels(p, train, px, py, time)
      else this.pose(p, px, py, time)
    }
    this.finish()
  }
}

function moving(role?: Motion): boolean {
  return role === 'roll' || role === 'rod' || role === 'steam' || role === 'beam'
}
