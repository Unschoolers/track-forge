import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { CITY_FRAMES as CITY } from '@/presentation/environments/cityscape/terraceArt'
import { DESERT_FRAMES as DESERT } from '@/presentation/environments/desert/terraceArt'
import { ROOM_FRAMES as ROOM } from '@/presentation/environments/kidsRoom/terraceArt'
import type { TerraceSpan } from '@/presentation/environments/terraceRings'
import type { ElevationAnchor } from './terrainElevation'

export type TerraceAnchor = TerraceSpan['a'] & {
  crest?: ElevationAnchor
  foot?: ElevationAnchor
}
const LIGHT = { pace: 3.6, shift: .39, day: 4, night: 11, center: 7, lens: 11 }
const FAN = { half: 18, speed: 2.1, repeat: 12 }
const BOT = { half: 18, arm: 9, blade: 7, rpm: 8, bob: 2.4, sway: .36 }
const DUNE = {
  crystal: 16, glimmer: 4, shine: 11, pulse: 2.8, turn: .43, bush: 16, drift: .88,
  tumble: 11, pace: 2.5, roll: 21, bounce: 4, cycle: 16, seed: 8,
}
const TOY = {
  pin: 19, base: 16, spin: 3.65, turn: 1.68, axle: 14, pair: 9.6, gap: 16.4,
  teeth: 10, shine: 5, star: 15, rock: .2, repeat: 8, pace: 2.7,
}
const ORBIT = { pace: 1.07, lift: .73, x: 45, y: 34, shadow: 7, small: 14, large: 19, bank: 1.8, dive: 2.25 }
const LIFT = { tall: 1.23 }
interface Pen {
  readonly parallax: number
  sprite(frame: number, x: number, y: number, half: number, angle: number): void
}

// A reusable brush in world space. The lower mounting plane moves with
// the crest, while the moving parts and their shadows sit at different heights.
export class TerraceMotion {
  private x = 0
  private y = 0
  private dx = 0
  private dy = 0
  private time = 0

  constructor(private readonly pen: Pen, private readonly environment: TrackEnvironmentId, private readonly night: boolean) {}

  private project(a: TerraceAnchor, cx: number, cy: number, time: number): void {
    this.time = time
    // The bank pass has already projected the crest onto its atlas triangle.
    // Reuse that exact point for the mount and its displacement for flight.
    if (a.crest) {
      this.x = a.crest.x
      this.y = a.crest.y
      this.dx = this.x - a.crestX
      this.dy = this.y - a.crestY
      return
    }
    const dx = a.x - cx, dy = a.y - cy
    const scale = a.lift * this.pen.parallax
    this.dx = dx * scale
    this.dy = dy * scale
    this.x = a.crestX + this.dx
    this.y = a.crestY + this.dy
  }

  detail(a: TerraceAnchor, cx: number, cy: number, time: number): void {
    this.project(a, cx, cy, time)
    if (this.environment === 'cityscape') this.city(a)
    else if (this.environment === 'desert') this.desert(a)
    else this.room(a)
  }

  private city(a: TerraceAnchor): void {
    const { x, y, time, pen } = this
    if (a.index % FAN.repeat === 0) {
      pen.sprite(CITY.vent, x, y, FAN.half, a.heading)
      pen.sprite(CITY.fan, x, y, FAN.half, a.phase + time * FAN.speed * a.reach)
      return
    }
    const wave = Math.sin(time * LIGHT.pace - a.index * LIGHT.shift)
    const size = LIGHT.center + (this.night ? LIGHT.night : LIGHT.day) * wave * wave
    pen.sprite(a.upper ? CITY.blue : CITY.amber, x, y, LIGHT.lens, 0)
    pen.sprite(a.upper ? CITY.glow : CITY.flare, x, y, size, 0)
  }

  private desert(a: TerraceAnchor): void {
    const { x, y, time, pen } = this
    if (a.upper && a.index % DUNE.seed === 0) {
      const twinkle = Math.cos(time * DUNE.pulse + a.phase)
      pen.sprite(DESERT.crystal, x, y, DUNE.crystal * a.reach, a.phase)
      pen.sprite(DESERT.glint, x, y, DUNE.glimmer + DUNE.shine * twinkle * twinkle, time * DUNE.turn)
    } else if (a.index % DUNE.cycle === DUNE.seed) {
      const phase = time * DUNE.drift + a.phase
      const step = DUNE.roll * Math.sin(phase)
      const bob = DUNE.bounce * Math.abs(Math.sin(phase * DUNE.pace))
      pen.sprite(DESERT.tumble, x + step * Math.cos(a.heading), y + step * Math.sin(a.heading) - bob,
        DUNE.tumble, step / DUNE.tumble)
    } else {
      const plant = a.reach > 1 ? DESERT.cactus : DESERT.yucca
      pen.sprite(plant, x, y, DUNE.bush * a.reach, a.phase)
    }
  }

  private room(a: TerraceAnchor): void {
    const { x, y, pen, time } = this
    if (a.index % TOY.repeat === 0) {
      const wave = Math.sin(time * TOY.pace + a.wind)
      pen.sprite(ROOM.star, x, y, TOY.star * a.reach, a.heading + wave * TOY.rock)
      if (this.night) pen.sprite(ROOM.bulb, x, y, TOY.shine * (1 + wave), 0)
    } else if (a.upper) {
      const turn = time * TOY.turn + a.heading
      pen.sprite(ROOM.gear, x, y, TOY.axle, turn)
      pen.sprite(ROOM.gear, x + TOY.gap * Math.cos(a.heading), y + TOY.gap * Math.sin(a.heading),
        TOY.pair, a.heading + Math.PI / TOY.teeth - time * TOY.turn)
    } else {
      pen.sprite(ROOM.base, x, y, TOY.base, a.heading)
      pen.sprite(ROOM.pinwheel, x, y, TOY.pin, time * TOY.spin * a.reach + a.phase)
    }
  }

  flight(a: TerraceAnchor, cx: number, cy: number, time: number): void {
    this.project(a, cx, cy, time)
    const t = time * ORBIT.pace + a.phase
    const cos = Math.cos(t), sin = Math.sin(t)
    const x = a.x + this.dx * LIFT.tall + ORBIT.x * cos
    const y = a.y + this.dy * LIFT.tall + ORBIT.y * sin
    if (this.environment === 'cityscape') {
      this.drone(x, y + BOT.bob * Math.sin(t * ORBIT.dive), a.heading + BOT.sway * sin)
      return
    }
    const frames = this.environment === 'desert' ? DESERT : ROOM
    const heading = Math.atan2(ORBIT.y * cos, -ORBIT.x * sin)
    const half = ORBIT.large + ORBIT.bank * Math.sin(t * ORBIT.dive)
    this.pen.sprite(frames.shadow, x - this.dx * ORBIT.lift + ORBIT.shadow, y - this.dy * ORBIT.lift + ORBIT.shadow,
      ORBIT.small, heading)
    this.pen.sprite(this.environment === 'desert' ? DESERT.hawk : ROOM.plane, x, y, half, heading)
  }

  private drone(x: number, y: number, heading: number): void {
    this.pen.sprite(CITY.drone, x, y, BOT.half, heading)
    const p = BOT.arm * (Math.cos(heading) - Math.sin(heading))
    const q = BOT.arm * (Math.cos(heading) + Math.sin(heading))
    const spin = BOT.rpm * this.time
    this.pen.sprite(CITY.fan, x + p, y + q, BOT.blade, spin)
    this.pen.sprite(CITY.fan, x - p, y - q, BOT.blade, spin)
    this.pen.sprite(CITY.fan, x + q, y - p, BOT.blade, -spin)
    this.pen.sprite(CITY.fan, x - q, y + p, BOT.blade, -spin)
  }
}
