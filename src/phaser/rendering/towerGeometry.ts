import { TAU } from '@/domain/config'
import { DISTRICT_CELL } from '@/presentation/environments/districtCatalog'
import { districtRoof } from '@/presentation/environments/districtSheet'
import { BEACON, crownKey, MATERIALS, PANEL, ROOF_SPAN, roofKey, ROTOR, type TowerFrame, type TowerSheet, WALL } from '@/presentation/environments/cityscape/towerAtlas'
import { CENTER, type Corner, towerProfile } from '@/presentation/environments/cityscape/towerProfiles'
import type { ZoneItem } from '@/presentation/environments/zoneItem'

const UNIT = 100
const MAX_SHIFT = .25
const REFERENCE_HEIGHT = 31
const NEAR = .72
const DECK = .91
const FAN = { radius: 7, period: 2_900 }
const SIGNAL = { radius: 17, cycle: 2_500, lit: 560 }
const UV = { stride: 4, second: 1, third: 2, fourth: 3, inset: .5, pitch: 8, density: .74 }
interface Face { left: Corner; right: Corner; start: number }
interface Rotor { x: number; y: number; start: number }

function region(frame: TowerFrame, x: number, y: number, width: number, height: number): TowerFrame {
  return {
    u: frame.u + (x + UV.inset) / PANEL * frame.w,
    v: frame.v + (y + UV.inset) / PANEL * frame.h,
    w: (width - 1) / PANEL * frame.w, h: (height - 1) / PANEL * frame.h,
  }
}

function patch(frame: TowerFrame, detail: typeof BEACON | typeof ROTOR): TowerFrame {
  const { x, y, radius } = detail
  return region(frame, x - radius, y - radius, radius + radius, radius + radius)
}

/** A single local mesh per nearby building. Each face is an ordered pair of
 * triangles that shares the regular image batch. UVs never change in motion. */
export class TowerGeometry {
  readonly vertices: number[] = []
  readonly indices: number[] = []
  readonly scale: number
  readonly x: number
  readonly y: number
  private readonly cos: number
  private readonly sin: number
  private readonly radius: number
  private readonly rise: number
  private readonly half: number
  private readonly walls: Face[] = []
  private readonly roof: number
  private readonly crown: number
  private readonly fans: Rotor[] = []
  private readonly beacon: Rotor | undefined
  private readonly phase: number
  private used = 0

  constructor(item: ZoneItem, sheet: Pick<TowerSheet, 'frame'>, night: boolean) {
    const { angle, size, variant } = item
    const { side, height, y } = districtRoof('downtown-block', variant)
    this.cos = Math.cos(angle)
    this.sin = Math.sin(angle)
    this.x = item.x - y * this.sin * size / UNIT
    this.y = item.y + y * this.cos * size / UNIT
    this.scale = size * side / UNIT / DISTRICT_CELL
    this.half = ROOF_SPAN / side * CENTER
    this.radius = size * NEAR
    this.rise = size * MAX_SHIFT * height / REFERENCE_HEIGHT / this.scale
    this.phase = item.phase
    const profile = towerProfile(variant)
    const material = sheet.frame(MATERIALS)
    for (const loop of profile.walls) {
      let last = loop.at(-1)
      for (const point of loop) {
        if (last) this.wall(last, point, material)
        last = point
      }
    }
    this.roof = this.quad(sheet.frame(roofKey(item)))
    this.crown = this.quad(sheet.frame(crownKey(variant)))
    for (const { x, y } of profile.fans) this.fans.push({ x: x - CENTER, y: y - CENTER, start: this.quad(patch(material, ROTOR)) })
    if (night && profile.beacon) {
      const { x, y } = profile.beacon
      this.beacon = { x: x - CENTER, y: y - CENTER, start: this.quad(patch(material, BEACON)) }
    }
  }

  private quad({ u, v, w, h }: TowerFrame): number {
    const start = this.vertices.length
    // Canvas frames start at the top. Mesh2D reads native bottom-up UVs.
    const top = 1 - v, bottom = top - h
    this.vertices.push(0, 0, u, top, 0, 0, u, bottom, 0, 0, u + w, top, 0, 0, u + w, bottom)
    return start
  }

  private wall(left: Corner, right: Corner, material: TowerFrame): void {
    const x = right.x - left.x, y = right.y - left.y
    const width = Math.min(WALL.width, Math.max(1, Math.round(Math.hypot(x, y) * UV.density / UV.pitch)) * UV.pitch)
    const shaded = y * this.cos + x * this.sin > x * this.cos - y * this.sin
    const start = this.quad(region(material, 0, shaded ? WALL.shade : 0, width, WALL.height))
    this.point(start, UV.second, left.x - CENTER, left.y - CENTER)
    this.point(start, UV.fourth, right.x - CENTER, right.y - CENTER)
    this.walls.push({ left, right, start })
  }

  private point(first: number, vertex: number, x: number, y: number): void {
    const slot = first + vertex * UV.stride
    this.vertices[slot] = x
    this.vertices[slot + 1] = y
  }

  private show(first: number): void {
    const a = first / UV.stride, b = a + UV.second, c = a + UV.third, d = a + UV.fourth
    // Refill the live prefix. Resetting the array length to zero discards
    // the backing store on V8, even when the next frame has identical faces.
    const indices = this.indices
    indices[this.used++] = a
    indices[this.used++] = b
    indices[this.used++] = c
    indices[this.used++] = 0
    indices[this.used++] = b
    indices[this.used++] = c
    indices[this.used++] = d
    indices[this.used++] = 0
  }

  private panel(start: number, x: number, y: number, half: number): void {
    this.point(start, 0, x - half, y - half)
    this.point(start, UV.second, x - half, y + half)
    this.point(start, UV.third, x + half, y - half)
    this.point(start, UV.fourth, x + half, y + half)
    this.show(start)
  }

  private sides(dx: number, dy: number): void {
    for (const { left, right, start } of this.walls) {
      // The clockwise edges facing away are hidden by the roof.
      if ((right.x - left.x) * dy <= (right.y - left.y) * dx) continue
      this.point(start, 0, left.x - CENTER + dx, left.y - CENTER + dy)
      this.point(start, UV.third, right.x - CENTER + dx, right.y - CENTER + dy)
      this.show(start)
    }
  }

  private turnFans(dx: number, dy: number, time: number): void {
    const angle = TAU * (time / FAN.period + this.phase)
    const a = Math.cos(angle) * FAN.radius, b = Math.sin(angle) * FAN.radius
    for (const fan of this.fans) {
      const { start } = fan
      const x = fan.x + dx, y = fan.y + dy
      this.point(start, 0, x - a + b, y - a - b)
      this.point(start, UV.second, x - a - b, y + a - b)
      this.point(start, UV.third, x + a + b, y - a + b)
      this.point(start, UV.fourth, x + a - b, y + a + b)
      this.show(start)
    }
  }

  /** All elevated layers move radially away from the view centre. Once
   * the unshifted roof leaves the view, its projection cannot re-enter. */
  footprint() {
    const radius = this.half * this.scale * (Math.abs(this.cos) + Math.abs(this.sin))
    return { left: this.x - radius, top: this.y - radius, right: this.x + radius, bottom: this.y + radius }
  }

  project(cameraX: number, cameraY: number, time: number): void {
    const x = this.x - cameraX, y = this.y - cameraY
    const ratio = this.rise / Math.sqrt(x * x + y * y + this.radius * this.radius)
    const dx = (x * this.cos + y * this.sin) * ratio
    const dy = (y * this.cos - x * this.sin) * ratio
    this.used = 0
    this.sides(dx * DECK, dy * DECK)
    this.panel(this.roof, dx * DECK, dy * DECK, this.half)
    if (this.fans.length) this.turnFans(dx * DECK, dy * DECK, time)
    this.panel(this.crown, dx, dy, this.half)
    const lamp = this.beacon
    if (lamp && (time + this.phase * SIGNAL.cycle) % SIGNAL.cycle < SIGNAL.lit) {
      this.panel(lamp.start, lamp.x + dx, lamp.y + dy, SIGNAL.radius)
    }
    this.indices.length = this.used
  }
}
