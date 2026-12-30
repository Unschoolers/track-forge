import { isRoomLandmark } from './landmarks'
import { createCutoutSheet, paintCutoutSheet, type Cutout, type Frame } from '../cutoutAtlas'
import type { ZoneItem } from '../zoneItem'
import { drawMovingArm, drawArmShadow, drawCargo } from './blockStreets'
import { CRANE, DISTRICTS, drawBrickCap, drawMiniArm, WORKSITE_VARIANT } from './brickArt'
import { drawCanopy, drawFortLights } from './fortArt'
import { bedEyes, deskBook, drawBedCover, drawPages } from './furniture'
import { BASKET_VARIANT, drawWashTop, DRUM } from './laundryArt'
import { paintBeam, paintCoach, paintEngine, paintFunnel, paintPiston, paintRoof, paintSteam, paintTender } from './locomotive'
import type { RoomAction } from './roomActions'
import { drawBeacon, drawDogEar, drawEyes, drawGate, drawHider, drawPencil, drawSoap, drawSpin, drawStar, drawWall } from './roomDetails'
import { CONFIGURATIONS, drawStationHouse } from './stationArt'
import { drawStandRoof, drawFrontRail, rows } from './toyLandmarks'

export type Subject = ZoneItem | RoomAction
export type Motion = 'spin' | 'bubble' | 'drape' | 'fabric' | 'star' | 'wave' | 'eyes' | 'page' | 'pencil' |
  'arm' | 'shade' | 'cargo' | 'lamp' | 'gate' | 'roll' | 'rod' | 'steam' | 'beam'
interface Size { w: number; h: number }
interface Box extends Size { x: number; y: number }
interface Layer extends Box {
  rise: number
  motion?: Motion
  angle?: number
  phase?: number
  scale?: number
}
interface Surface extends Layer { frames: Frame[] }
export interface RoomPlan {
  panels: Surface[]
  walls: { frame: Frame; bounds: Box }[]
  rise: number
}

const HALF = .5
const QUARTER = .25
const NORMAL = 2
const FINE = 3
const TOP_ROW = 7
const POST = { y: 14, rise: 3, lens: 24, main: -32 }
const CAP = { margin: 14, rise: 10 }
const HOUSE = { rise: 9, width: 50, height: 10, density: 3 }
const ROLLING = { cab: -27, chimney: 23, lamp: 38, coal: -65, coach: -121, rod: 7, rail: 15 }
const DRIFT = [0, QUARTER, HALF, HALF + QUARTER]
const WINK = { tiny: .33 }

interface Layout {
  add(art: Cutout, layer: Partial<Layer>): void
  wall(bounds: Box, color: string, rise: number): void
  night: boolean
  key: string
}

// Crop the transparent margins at authoring time. An off-centre frame
// retains its original pivot in local coordinates.
function art(key: string, box: Size & Partial<Box>, paint: Cutout['paint'], density = NORMAL): Cutout {
  return { x: 0, y: 0, key, ...box, density, paint }
}

function peeker({ add }: Layout, x: number, y: number, scale: number): void {
  add({ ...art('eyes', { w: 48, h: 48 }, drawEyes), poses: 3 }, { x, y, motion: 'eyes', scale, rise: 1 })
  for (const phase of DRIFT) {
    add(art('star', { w: 24, h: 24 }, drawStar), { x, y, phase, scale, motion: 'star', rise: 8 })
  }
}

function laundry({ key, add, night }: Layout, variant: number): void {
  const frame = variant === BASKET_VARIANT ? { x: 4, y: 13, w: 108, h: 100 } : { x: -6, y: -2, w: 68, h: 84 }
  add(art(key, frame, ctx => drawWashTop(ctx, variant, night)), { rise: 6 })
  if (variant !== BASKET_VARIANT) {
    add(art('soap', { w: 40, h: 40 }, ctx => drawSpin(ctx, night), FINE), { x: DRUM.x, y: DRUM.y, rise: 6, motion: 'spin' })
  }
  for (const phase of DRIFT) add(art('bubble', { w: 24, h: 24 }, drawSoap), { rise: 10, phase, motion: 'bubble' })
}

function camp({ key, add, night }: Layout, variant: number): void {
  add(art(key, { w: 96, h: 96 }, ctx => drawCanopy(ctx, variant, night)), { rise: 10, motion: 'fabric' })
  add(art('garland', { w: 80, h: 48, y: 24 }, ctx => drawFortLights(ctx, night)), { rise: 7, motion: 'drape' })
}

function pencil() {
  return { ...art('pencil', { w: 52, h: 10 }, drawPencil, FINE), poses: 2 }
}

function desk({ key, add, night }: Layout, variant: number): void {
  const { x, y, angle } = deskBook(variant)
  add(art(key, { w: 76, h: 86, x, y }, ctx => drawPages(ctx, variant, night)), { rise: 5 })
  const tip = { x: 17, y: 21 }
  add(art('ear', { w: 18, h: 18 }, drawDogEar), {
    x: x + tip.x * Math.cos(angle) - tip.y * Math.sin(angle), y: y + tip.y * Math.cos(angle) + tip.x * Math.sin(angle),
    angle, motion: 'page', rise: 6,
  })
  add(pencil(), { x, y, angle, motion: 'pencil', rise: 6 })
}

function sketch({ add }: Layout) {
  add(pencil(), { x: 72, y: 40, w: 104, h: 20, angle: -1, rise: 8, motion: 'pencil' })
  for (const phase of DRIFT) {
    add(art('star', { w: 24, h: 24 }, drawStar), { x: -92, y: -39, phase, scale: 1, motion: 'star', rise: 5 })
  }
}

function bed(layout: Layout, variant: number): void {
  const { add, key, night } = layout
  add(art(key, { w: 104, h: 98 }, ctx => drawBedCover(ctx, variant, night)), { rise: 8, motion: 'fabric' })
  const { x, y } = bedEyes(variant)
  peeker(layout, x, y, WINK.tiny)
}

function stands({ key, add, night }: Layout, variant: number): void {
  for (const [index, row] of rows(variant).entries()) {
    add(art(`${key}:${index}`, { w: 100, h: 36, y: row.y }, ctx => row.paint(ctx, night)),
      { rise: TOP_ROW - index, phase: index, motion: 'wave' })
  }
  add(art('rail', { w: 78, h: 10, y: 33 }, ctx => drawFrontRail(ctx, night)), { rise: 9 })
  add(art(key, { w: 104, h: 54, x: 5, y: -26 }, ctx => drawStandRoof(ctx, variant, night)), { rise: 9 })
}

function city({ key, add, wall, night }: Layout, variant: number): void {
  const blocks = DISTRICTS[variant] ?? []
  for (const [i, tower] of blocks.entries()) {
    const top = tower.layers[tower.layers.length - 1] ?? tower.layers[0]
    const x = top.x + top.w * HALF, y = top.y + top.h * HALF
    wall(top, top.color, CAP.rise)
    add(art(`${key}:${i}`, { w: top.w + CAP.margin, h: top.h + CAP.margin, x, y }, ctx => drawBrickCap(ctx, tower, night), FINE),
      { rise: CAP.rise })
    if ('beacon' in tower && tower.beacon) signal(add, x, y, CAP.rise, i)
  }
  if (variant === WORKSITE_VARIANT) {
    add(art('jib', { w: 88, h: 34 }, ctx => drawMiniArm(ctx, night)), { ...CRANE, rise: 8, motion: 'arm' })
  }
}

function signal(add: Layout['add'], x: number, y: number, rise: number, phase: number): void {
  add({ ...art('lamp', { w: 22, h: 22 }, drawBeacon), poses: 2 }, { x, y, rise, phase, motion: 'lamp' })
}

function engine({ add, night }: Layout): void {
  const { cab, chimney, coal, rod, rail, lamp } = ROLLING
  add(art('tender', { w: 64, h: 54 }, ctx => paintTender(ctx, night)), { x: coal, motion: 'roll', rise: 2 })
  add(art('motor', { w: 104, h: 64 }, ctx => paintEngine(ctx, night)), { motion: 'roll', rise: 2 })
  for (const y of [-rail, rail]) add(art('piston', { w: 48, h: 6 }, paintPiston, FINE), { x: rod, y, rise: 2, motion: 'rod' })
  add(art('cab', { w: 34, h: 36 }, ctx => paintRoof(ctx, night), FINE), { x: cab, rise: 7, motion: 'roll' })
  add(art('stack', { w: 18, h: 18 }, paintFunnel, FINE), { x: chimney, rise: 6, motion: 'roll' })
  if (night) add({ ...art('headlight', { w: 76, h: 44 }, paintBeam), x: 24 }, { x: lamp + POST.lens, motion: 'beam' })
  for (const phase of DRIFT) {
    add(art('steam', { w: 24, h: 24 }, ctx => paintSteam(ctx, night), FINE), { x: chimney, rise: 9, phase, motion: 'steam' })
  }
}

export const COACH_LENGTH = 282
function express(layout: Layout, length: number): void {
  if (length >= COACH_LENGTH) {
    layout.add(art('coach', { w: 80, h: 56 }, ctx => paintCoach(ctx, layout.night)), { x: ROLLING.coach, rise: 2, motion: 'roll' })
  }
  engine(layout)
  crossing(layout.add, 0, POST.main)
}

function depot(layout: Layout, variant: number): void {
  const { key, add, wall, night } = layout
  const { roof, paint, signalX } = CONFIGURATIONS[variant] ?? CONFIGURATIONS[0]
  wall(roof, paint, HOUSE.rise)
  add(art(key, { w: 106, h: 66, y: -12 }, ctx => drawStationHouse(ctx, variant, night)), { rise: HOUSE.rise })
  engine(layout)
  crossing(add, signalX, POST.y)
}

function crossing(add: Layout['add'], signalX: number, y: number): void {
  signal(add, signalX, y, POST.rise, 0)
  add({ ...art('barrier', { w: 26, h: 6 }, drawGate, FINE), x: 9 }, { x: signalX, y, motion: 'gate', rise: POST.rise })
}

function gantry({ add, night }: Layout): void {
  add({ ...art('cast', { w: 366, h: 44 }, ctx => drawArmShadow(ctx, night), 1), x: 127 }, { motion: 'shade' })
  add({ ...art('crane', { w: 366, h: 44 }, ctx => drawMovingArm(ctx, night)), x: 127 }, { rise: 18, motion: 'arm' })
  add({ ...art('payload', { w: 48, h: 72 }, ctx => drawCargo(ctx, night)), x: 16, y: 29 }, { rise: 13, motion: 'cargo' })
}

const BUILDERS = {
  'toy-depot': depot, 'art-pad': desk, 'blanket-fort': camp, 'wash-station': laundry,
  'brick-tower': city, 'bed-frame': bed, 'toy-stand': stands,
}
export function roomKey(item: Subject): string {
  if ('action' in item) return item.action === 'express' && item.length >= COACH_LENGTH ? 'long' : item.action
  return `${item.feature}:${item.variant}`
}

function furnish(layout: Layout, item: Subject): void {
  if ('action' in item) {
    if (item.action === 'express') express(layout, item.length)
    else if (item.action === 'gantry') gantry(layout)
    else if (item.action === 'sketch') sketch(layout)
    else {
      layout.add(art('hider', { w: 56, h: 48 }, ctx => drawHider(ctx, layout.night), FINE), { rise: 1 })
      peeker(layout, 0, 0, 1)
    }
  } else {
    if (!isRoomLandmark(item.feature)) throw new Error('Missing room cutout painter')
    BUILDERS[item.feature](layout, item.variant)
  }
}

export function planRoomAtlas(items: readonly Subject[], night: boolean) {
  const sheet = createCutoutSheet()
  const plans = new Map<string, RoomPlan>()
  for (const item of items) {
    const key = roomKey(item)
    if (plans.has(key)) continue
    const plan: RoomPlan = { panels: [], walls: [], rise: 0 }
    furnish({
      key, night,
      add(artwork, layer) {
        const { x, y, w, h } = artwork
        plan.panels.push({ x, y, w, h, rise: 0, ...layer, frames: sheet.register(artwork) })
      },
      wall(bounds, color, rise) {
        const wall = art(`siding:${color}`, { w: HOUSE.width, h: HOUSE.height }, ctx => drawWall(ctx, color, night), HOUSE.density)
        const frame = sheet.register(wall)[0]
        if (!frame) throw new Error('Missing room siding')
        plan.walls.push({ bounds, frame })
        plan.rise = rise
      },
    }, item)
    plans.set(key, plan)
  }
  return { plans, page: sheet.pack() }
}

export function* roomAtlas(items: readonly Subject[], night: boolean) {
  const { plans, page } = planRoomAtlas(items, night)
  const canvas = yield* paintCutoutSheet(page)
  return { canvas, plans }
}
