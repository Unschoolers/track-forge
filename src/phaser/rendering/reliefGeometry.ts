import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/geometry/vector2'
import { LOT_CELL, RESORT_CELL } from '@/presentation/environments/desert/art'
import { isOutpost } from '@/presentation/environments/desert/catalog'
import { lotWalls } from '@/presentation/environments/desert/lotRelief'
import { roofFixture } from '@/presentation/environments/desert/outpostLighting'
import { resortWalls } from '@/presentation/environments/desert/resortRoofs'
import { DESERT_SHEETS } from '@/presentation/environments/desert/sheets'
import { type FACADES, type RaisedItem, reliefKey, type ReliefSheet, TOPS, wallKey } from '@/presentation/environments/reliefAtlas'
import { zoneStampBounds } from '@/presentation/environments/zoneViewBounds'
import { ProjectedGeometry } from './projectedGeometry'
import type { ZoneSprite } from './zoneRenderTypes'

const UNIT = 100
const NEAR = .72
const HALF = .5
const BREEZE = { frameMs: 250, steps: 16, turn: .046 }
const PANEL = { minimum: .08, length: 56 }
type Building = keyof typeof FACADES
type Fixture = Vector2 & { readonly image: ZoneSprite }

function local({ x, y }: Vector2, feature: Building) {
  const { width, left, top } = feature === 'casino' ? RESORT_CELL : LOT_CELL
  const scale = width / DESERT_SHEETS.strip.cell
  return { x: left + x * scale, y: top + y * scale }
}

/** Local coordinates are the same 100-unit space used to paint the base.
 * The wall feet never move. A fixture may share the roof's world offset. */
export class ReliefGeometry extends ProjectedGeometry {
  readonly x: number
  readonly y: number
  readonly scale: number
  private readonly cos: number
  private readonly sin: number
  private readonly radius: number
  private readonly rise: number
  private readonly roof: number
  private readonly width: number
  private readonly height: number
  private readonly center: number
  private readonly light: Fixture | undefined
  private tick = -1
  private a = 0
  private b = 0

  constructor(private readonly item: RaisedItem, sheet: Pick<ReliefSheet, 'frame'>, fixture?: Fixture) {
    super()
    this.x = item.x
    this.y = item.y
    this.scale = item.size / UNIT
    this.cos = Math.cos(item.angle)
    this.sin = Math.sin(item.angle)
    this.radius = item.size * NEAR
    const { feature, variant } = item
    const { width, height, lift, centerY } = TOPS[feature]
    this.width = width * HALF
    this.height = height * HALF
    this.center = centerY
    this.rise = UNIT * lift
    if (isOutpost(feature) && roofFixture(feature, variant)) this.light = fixture
    if (feature === 'casino') this.walls(feature, resortWalls(variant), sheet)
    else if (isOutpost(feature)) this.walls(feature, lotWalls(feature, variant), sheet)
    this.roof = this.quad(sheet.frame(reliefKey(item)))
  }

  private walls(feature: Building, loops: readonly (readonly Vector2[])[], sheet: Pick<ReliefSheet, 'frame'>): void {
    const sun = sheet.frame(wallKey(feature, false)), shade = sheet.frame(wallKey(feature, true))
    for (const loop of loops) {
      const end = loop.at(-1)
      if (!end) continue
      let left = local(end, feature)
      for (const point of loop) {
        const right = local(point, feature)
        const x = right.x - left.x, y = right.y - left.y
        const frame = y * this.cos + x * this.sin > x * this.cos - y * this.sin ? shade : sun
        const fraction = Math.min(1, Math.max(PANEL.minimum, Math.hypot(x, y) / PANEL.length))
        this.addFace(left, right, { ...frame, w: frame.w * fraction })
        left = right
      }
    }
  }

  footprint() {
    return zoneStampBounds(this.item)
  }

  // The fixture sprite is destroyed when its pose leaves the window.
  override get reusable(): boolean { return !this.light }

  private fronds(x: number, y: number, time: number): void {
    const tick = Math.floor(Math.max(0, time) / BREEZE.frameMs)
    if (tick !== this.tick) {
      this.tick = tick
      const turn = BREEZE.turn * Math.sin(TAU * (this.item.phase + tick / BREEZE.steps))
      this.a = this.width * Math.cos(turn)
      this.b = this.width * Math.sin(turn)
    }
    this.rotatedPanel(this.roof, x, y, this.a, this.b)
  }

  project(cameraX: number, cameraY: number, time: number): void {
    const x = this.x - cameraX, y = this.y - cameraY
    const ratio = this.rise / Math.sqrt(x * x + y * y + this.radius * this.radius)
    const dx = (x * this.cos + y * this.sin) * ratio
    const dy = (y * this.cos - x * this.sin) * ratio
    this.begin()
    this.sides(dx, dy)
    if (this.item.feature === 'palm') this.fronds(dx, dy, time)
    else this.panel(this.roof, dx, dy + this.center, this.width, this.height)
    this.finish()
    const lamp = this.light
    if (lamp) lamp.image.setPosition(lamp.x + x * ratio * this.scale, lamp.y + y * ratio * this.scale)
  }
}
