import { TAU } from '@/domain/config'
import { DISTRICT_CELL } from '@/presentation/environments/districtCatalog'
import { districtRoof } from '@/presentation/environments/districtSheet'
import { BEACON, crownKey, MATERIALS, PANEL, ROOF_SPAN, roofKey, ROTOR, type TowerFrame, type TowerSheet, WALL } from '@/presentation/environments/cityscape/towerAtlas'
import { CENTER, type Corner, type Ink, towerProfile } from '@/presentation/environments/cityscape/towerProfiles'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { ProjectedGeometry } from './projectedGeometry'

const UNIT = 100
const MAX_SHIFT = .25
const REFERENCE_HEIGHT = 31
const NEAR = .72
const DECK = .91
const FAN = { radius: 7, period: 2_900 }
const SIGNAL = { radius: 17, cycle: 2_500, lit: 560 }
const UV = { second: 1, third: 2, fourth: 3, inset: .5, pitch: 8, density: .74 }
interface Panel extends Ink { start: number }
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
export class TowerGeometry extends ProjectedGeometry {
  override readonly scale: number
  override readonly x: number
  override readonly y: number
  private readonly cos: number
  private readonly sin: number
  private readonly radius: number
  private readonly rise: number
  private readonly half: number
  private readonly roof: Panel
  private readonly crown: Panel
  private readonly fans: Rotor[] = []
  private readonly beacon: Panel | undefined
  private readonly phase: number

  constructor(item: ZoneItem, sheet: Pick<TowerSheet, 'frame'>, night: boolean) {
    super()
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
    this.roof = this.trim(sheet.frame(roofKey(item)), profile.roof)
    this.crown = this.trim(sheet.frame(crownKey(variant)), profile.crown)
    for (const { x, y } of profile.fans) this.fans.push({ x: x - CENTER, y: y - CENTER, start: this.quad(patch(material, ROTOR)) })
    if (night && profile.beacon) {
      const { x, y } = profile.beacon
      const { radius } = SIGNAL
      this.beacon = {
        left: x - CENTER - radius, top: y - CENTER - radius, right: x - CENTER + radius, bottom: y - CENTER + radius,
        start: this.quad(patch(material, BEACON)),
      }
    }
  }

  // Trim the quad in texture and model space together. Keep the original
  // texel centres, including on asymmetric roofs. No runtime pixel readback.
  private trim(frame: TowerFrame, { left, top, right, bottom }: Ink): Panel {
    const start = this.quad({
      u: frame.u + frame.w * left / PANEL, v: frame.v + frame.h * top / PANEL,
      w: frame.w * (right - left) / PANEL, h: frame.h * (bottom - top) / PANEL,
    })
    const unit = (this.half + this.half) / PANEL
    return {
      start, left: left * unit - this.half, top: top * unit - this.half,
      right: right * unit - this.half, bottom: bottom * unit - this.half,
    }
  }

  private wall(left: Corner, right: Corner, material: TowerFrame): void {
    const x = right.x - left.x, y = right.y - left.y
    const width = Math.min(WALL.width, Math.max(1, Math.round(Math.hypot(x, y) * UV.density / UV.pitch)) * UV.pitch)
    const shaded = y * this.cos + x * this.sin > x * this.cos - y * this.sin
    this.addFace(
      { x: left.x - CENTER, y: left.y - CENTER },
      { x: right.x - CENTER, y: right.y - CENTER },
      region(material, 0, shaded ? WALL.shade : 0, width, WALL.height),
    )
  }

  private trimmedPanel({ start, left, top, right, bottom }: Panel, x: number, y: number): void {
    this.point(start, 0, x + left, y + top)
    this.point(start, UV.second, x + left, y + bottom)
    this.point(start, UV.third, x + right, y + top)
    this.point(start, UV.fourth, x + right, y + bottom)
    this.show(start)
  }

  private turnFans(dx: number, dy: number, time: number): void {
    const angle = TAU * (time / FAN.period + this.phase)
    const a = Math.cos(angle) * FAN.radius, b = Math.sin(angle) * FAN.radius
    for (const fan of this.fans) {
      const { start } = fan
      const x = fan.x + dx, y = fan.y + dy
      this.rotatedPanel(start, x, y, a, b)
    }
  }

  /** All elevated layers move radially away from the view centre. Once
   * the unshifted roof leaves the view, its projection cannot re-enter. */
  override footprint() {
    // The original district cell encloses the walls, rotors and beacon.
    // Only the painted roof and crown can overhang that cell.
    const { roof, crown, scale } = this
    const x = Math.max(CENTER, -roof.left, roof.right, -crown.left, crown.right)
    const y = Math.max(CENTER, -roof.top, roof.bottom, -crown.top, crown.bottom)
    const cos = Math.abs(this.cos), sin = Math.abs(this.sin)
    const w = (x * cos + y * sin) * scale, h = (x * sin + y * cos) * scale
    return { left: this.x - w, top: this.y - h, right: this.x + w, bottom: this.y + h }
  }

  override project(cameraX: number, cameraY: number, time: number): void {
    const x = this.x - cameraX, y = this.y - cameraY
    const ratio = this.rise / Math.sqrt(x * x + y * y + this.radius * this.radius)
    const dx = (x * this.cos + y * this.sin) * ratio
    const dy = (y * this.cos - x * this.sin) * ratio
    this.begin()
    this.sides(dx * DECK, dy * DECK)
    this.trimmedPanel(this.roof, dx * DECK, dy * DECK)
    if (this.fans.length) this.turnFans(dx * DECK, dy * DECK, time)
    this.trimmedPanel(this.crown, dx, dy)
    const lamp = this.beacon
    if (lamp && (time + this.phase * SIGNAL.cycle) % SIGNAL.cycle < SIGNAL.lit) {
      this.trimmedPanel(lamp, dx, dy)
    }
    this.finish()
  }
}
