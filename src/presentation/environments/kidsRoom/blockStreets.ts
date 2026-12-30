import { TAU } from '@/domain/config'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

interface Point {
  readonly x: number
  readonly y: number
}

interface Plate extends Point {
  readonly w: number
  readonly h: number
}

interface Brick extends Plate {
  readonly color: string
}

const TILE = { width: 768, height: 512, plateWidth: 96, plateHeight: 128 }
const STUD = { pitch: 12, inset: 6, radius: 2.65, offset: 1.15, shine: .72 }
const SMALL_STUD = { pitch: 8, inset: 4, radius: 1.65, offset: .9, shine: .47 }
const SKIN_EDGE = { highlight: 1.4, thickness: 3, offset: 1.7 }
const HALF = .5
const GROUND = {
  grid: ['#639351', '#659649', '#6b9c51', '#5c8b4e', '#598947'],
  dayTop: '#c2d89a', nightTop: '#52766d',
}
const AVENUE = {
  horizontal: { x: 0, y: 227, w: TILE.width, h: 58 },
  vertical: { x: 353, y: 0, w: 62, h: TILE.height },
  verge: 7, lip: 1.8, setback: 7,
  laneH: 'M-48 256H320M456 256H816',
  laneV: 'M384 -64V194M384 320V576',
  dashH: { mark: 10, gap: 14 }, dashV: { mark: 11, gap: 21 }, dashWidth: 1.6,
  horizontalStops: 'M337 237V253M431 260V275',
  verticalStops: 'M388 212H404M365 300H380',
  crossingsH: [{ x: 341, y: 237 }, { x: 418, y: 237 }],
  crossingsV: [{ x: 363, y: 215 }, { x: 363, y: 288 }],
  curbCuts: [{ x: 334, y: 225 }, { x: 418, y: 225 }, { x: 334, y: 282 }, { x: 418, y: 282 }],
  crossing: { stripe: 2.8, width: 8.2, depth: 6.5, pitch: 6.1, count: 7 },
  cut: { w: 15, h: 5, inset: 1 },
}
const AVENUE_LIGHTS = [
  { x: 333, y: 216 }, { x: 434, y: 216 }, { x: 333, y: 296 }, { x: 434, y: 296 },
  { x: 141, y: 219 }, { x: 628, y: 293 }, { x: 343, y: 112 }, { x: 424, y: 409 },
]
const LAMP = {
  footing: { x: -3, y: -3, w: 8, h: 8 }, stem: { x: 0, y: -6, w: 2.4, h: 8 },
  casing: { x: 0, y: -9, rx: 4, ry: 3 }, lens: { x: -1, y: -9, rx: 2.7, ry: 1.65 }, reach: 29,
}

const DAY = {
  seam: '#3d7141', darkStud: '#2d542980', brightStud: '#e6edc388', street: '#5a6666',
  junction: '#626c67', curb: '#a6ab91', curbShade: '#3d5046', curbTop: '#cad0b2',
  marking: '#e3e7c2', recess: '#333f3b', metal: '#526160', lamp: '#ffedb6',
  plaza: '#cbb992', paving: '#ac9b7d', trim: '#d2c9a3', shadow: '#242e314b',
  water: '#59a4a0', waterEdge: '#96c9be', soil: '#496a47',
}
const NIGHT = {
  seam: '#294a49', darkStud: '#16263e82', brightStud: '#73948c85', street: '#3a4552',
  junction: '#424e56', curb: '#63747a', curbShade: '#28383e', curbTop: '#7a8d8e',
  marking: '#b1bcc0', recess: '#263042', metal: '#435561', lamp: '#ffdc92',
  plaza: '#746e69', paving: '#5c575d', trim: '#8b8580', shadow: '#0c1a319b',
  water: '#487a85', waterEdge: '#83b4bb', soil: '#37554e',
}
type Palette = typeof DAY

function box(ctx: CanvasRenderingContext2D, rect: Plate, color: string | CanvasGradient): void {
  ctx.fillStyle = color
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h)
}

function stroke(ctx: CanvasRenderingContext2D, path: Path2D, color: string, width: number): void {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke(path)
}

function studs(ctx: CanvasRenderingContext2D, rect: Plate, shape: typeof STUD, color: string, palette: Palette): void {
  const rim = new Path2D()
  const face = new Path2D()
  const gleam = new Path2D()
  for (let y = rect.y + shape.inset; y < rect.y + rect.h - shape.radius; y += shape.pitch) {
    for (let x = rect.x + shape.inset; x < rect.x + rect.w - shape.radius; x += shape.pitch) {
      rim.moveTo(x + shape.offset + shape.radius, y + shape.offset)
      rim.arc(x + shape.offset, y + shape.offset, shape.radius, 0, TAU)
      face.moveTo(x + shape.radius, y)
      face.arc(x, y, shape.radius, 0, TAU)
      gleam.moveTo(x - shape.offset + shape.shine, y - shape.offset)
      gleam.arc(x - shape.offset, y - shape.offset, shape.shine, 0, TAU)
    }
  }
  ctx.fillStyle = palette.darkStud
  ctx.fill(rim)
  ctx.fillStyle = color
  ctx.fill(face)
  ctx.fillStyle = palette.brightStud
  ctx.fill(gleam)
}

function baseplates(ctx: CanvasRenderingContext2D, palette: Palette, night: boolean): void {
  const { width, height, plateWidth, plateHeight } = TILE
  ctx.fillStyle = palette.seam
  ctx.fillRect(0, 0, width, height)
  for (let y = 0; y < height; y += plateHeight) {
    for (let x = 0; x < width; x += plateWidth) {
      const panel = { x, y, w: plateWidth - 1, h: plateHeight - 1 }
      const panelIndex = (x / plateWidth + y / plateHeight) % GROUND.grid.length
      const albedo = GROUND.grid[panelIndex] ?? palette.seam
      box(ctx, panel, flatArtColor(albedo, night))
      box(ctx, { ...panel, h: 1 }, night ? GROUND.nightTop : GROUND.dayTop)
      box(ctx, { ...panel, w: 1 }, night ? GROUND.nightTop : GROUND.dayTop)
      const face = flatArtColor(albedo, night)
      studs(ctx, panel, STUD, face, palette)
    }
  }
}

function stripeCrossings(ctx: CanvasRenderingContext2D, palette: Palette): void {
  const { crossingsH, crossingsV, crossing } = AVENUE
  ctx.fillStyle = palette.marking
  for (const { x, y } of crossingsH) {
    for (let index = 0; index < crossing.count; index++) {
      ctx.fillRect(x, y + index * crossing.pitch, crossing.width, crossing.stripe)
    }
  }
  for (const { x, y } of crossingsV) {
    for (let index = 0; index < crossing.count; index++) {
      ctx.fillRect(x + index * crossing.pitch, y, crossing.stripe, crossing.depth)
    }
  }
}

function streets(ctx: CanvasRenderingContext2D, palette: Palette): void {
  const { horizontal, vertical, verge, lip, setback } = AVENUE
  box(ctx, { ...horizontal, y: horizontal.y - verge, h: horizontal.h + verge + verge }, palette.curb)
  box(ctx, { ...vertical, x: vertical.x - verge, w: vertical.w + verge + verge }, palette.curb)
  box(ctx, { ...horizontal, y: horizontal.y - verge, h: lip }, palette.curbTop)
  box(ctx, { ...vertical, x: vertical.x - verge, w: lip }, palette.curbTop)
  box(ctx, { ...horizontal, y: horizontal.y + horizontal.h + verge - lip, h: lip }, palette.curbShade)
  box(ctx, { ...vertical, x: vertical.x + vertical.w + verge - lip, w: lip }, palette.curbShade)
  box(ctx, horizontal, palette.street)
  box(ctx, vertical, palette.street)
  box(ctx, { x: vertical.x, y: horizontal.y, w: vertical.w, h: horizontal.h }, palette.junction)
  box(ctx, { ...horizontal, y: horizontal.y + 1, h: 1 }, palette.curbShade)
  box(ctx, { ...vertical, x: vertical.x + 1, w: 1 }, palette.curbShade)
  ctx.setLineDash([AVENUE.dashH.mark, AVENUE.dashH.gap])
  stroke(ctx, new Path2D(AVENUE.laneH), palette.marking, AVENUE.dashWidth)
  ctx.setLineDash([AVENUE.dashV.mark, AVENUE.dashV.gap])
  stroke(ctx, new Path2D(AVENUE.laneV), palette.marking, AVENUE.dashWidth)
  ctx.setLineDash([])
  stroke(ctx, new Path2D(AVENUE.horizontalStops), palette.marking, AVENUE.dashWidth)
  stroke(ctx, new Path2D(AVENUE.verticalStops), palette.marking, AVENUE.dashWidth)
  stripeCrossings(ctx, palette)
  for (const cut of AVENUE.curbCuts) {
    box(ctx, { ...cut, w: AVENUE.cut.w, h: AVENUE.cut.h }, palette.recess)
    box(ctx, { ...cut, x: cut.x + AVENUE.cut.inset, w: AVENUE.cut.w - setback, h: AVENUE.cut.inset }, palette.marking)
  }
}

function light(ctx: CanvasRenderingContext2D, point: Point, palette: Palette, night: boolean): void {
  ctx.save()
  ctx.translate(point.x, point.y)
  const { footing, stem, casing, lens, reach } = LAMP
  if (night) {
    const wash = ctx.createRadialGradient(lens.x, lens.y, 0, lens.x, lens.y, reach)
    wash.addColorStop(0, '#ffd18b6e')
    wash.addColorStop(1, '#ffd18b00')
    fillArtEllipse(ctx, { ...lens, rx: reach, ry: reach }, wash)
  }
  box(ctx, footing, palette.recess)
  box(ctx, stem, palette.metal)
  fillArtEllipse(ctx, casing, palette.recess)
  fillArtEllipse(ctx, lens, palette.lamp)
  ctx.restore()
}

const PLAZAS = [
  { x: 489, y: 67, w: 214, h: 113, brick: '#cba788', flower: '#da7757', fountain: true },
  { x: 67, y: 335, w: 229, h: 118, brick: '#c3ac81', flower: '#eab84f', fountain: true },
  { x: 500, y: 343, w: 192, h: 108, brick: '#b4a88b', flower: '#53a483', fountain: false },
]
const LAWN = {
  shade: { x: 2, y: 3 },
  planter: { x: -21, y: -19, w: 42, h: 38 },
  inner: { x: -18, y: -16, w: 36, h: 32 },
  stems: [{ x: -10, y: -8 }, { x: 10, y: -9 }, { x: -10, y: 9 }, { x: 10, y: 8 }],
  crown: { x: -1, y: -1, rx: 8, ry: 7 },
  bud: { x: -1.7, y: -2.1, rx: 2.8, ry: 2.6 },
}
const COURTYARD = {
  frame: 3, walkway: 15,
  left: 32, right: 34, near: 27, far: 28,
  seam: 1, pitch: 14,
  bench: { x: -11, y: -3, w: 22, h: 6 },
  benchTop: { x: -10, y: -3, w: 20, h: 2 },
  benchOffset: 39,
  bowl: { x: 0, y: 0, rx: 25, ry: 22 },
  pool: { x: 0, y: 0, rx: 20, ry: 17 },
  ripple: { x: -2, y: -2, rx: 11, ry: 9 },
  pump: { x: -2, y: -3, rx: 4.5, ry: 4.5 },
  pennant: 'M-17 -11H17V11H-17Z M-13 -8 -4 -2 -13 7Z M-2 -8 7 -2 -2 7Z M9 -8 15 -2 9 7Z',
}

function moldedBrick(ctx: CanvasRenderingContext2D, brick: Brick, palette: Palette, night: boolean): void {
  const shade = { ...brick, x: brick.x + SKIN_EDGE.offset, y: brick.y + SKIN_EDGE.thickness }
  const top = { x: brick.x + brick.w * HALF, y: brick.y + brick.h * HALF, rx: brick.w * HALF, ry: brick.h * HALF }
  box(ctx, shade, palette.recess)
  box(ctx, brick, reliefFill(ctx, top, { albedo: brick.color, finish: 'skin' }, night))
  box(ctx, { ...brick, h: SKIN_EDGE.highlight }, palette.brightStud)
  studs(ctx, brick, SMALL_STUD, flatArtColor(brick.color, night), palette)
}

function planter(ctx: CanvasRenderingContext2D, point: Point, flower: string, palette: Palette, night: boolean): void {
  ctx.save()
  ctx.translate(point.x, point.y)
  const bed = LAWN.planter
  box(ctx, { ...bed, x: bed.x + LAWN.shade.x, y: bed.y + LAWN.shade.y }, palette.recess)
  box(ctx, bed, palette.trim)
  box(ctx, LAWN.inner, palette.soil)
  const crown = LAWN.crown
  const paint = reliefFill(ctx, crown, { albedo: '#588447', finish: 'leaf' }, night)
  const bud = flatArtColor(flower, night)
  for (const stem of LAWN.stems) {
    ctx.save()
    ctx.translate(stem.x, stem.y)
    fillArtEllipse(ctx, crown, paint)
    fillArtEllipse(ctx, LAWN.bud, bud)
    ctx.restore()
  }
  ctx.restore()
}

function plazaCenter(ctx: CanvasRenderingContext2D, point: Point, fountain: boolean, palette: Palette): void {
  ctx.save()
  ctx.translate(point.x, point.y)
  const { bench, benchTop, benchOffset, bowl, pool, ripple, pump, pennant } = COURTYARD
  if (fountain) {
    fillArtEllipse(ctx, { ...bowl, x: LAWN.shade.x, y: LAWN.shade.y }, palette.shadow)
    fillArtEllipse(ctx, bowl, palette.curbTop)
    fillArtEllipse(ctx, pool, palette.water)
    ctx.beginPath()
    ctx.ellipse(ripple.x, ripple.y, ripple.rx, ripple.ry, 0, 0, TAU)
    ctx.lineWidth = 1
    ctx.strokeStyle = palette.waterEdge
    ctx.stroke()
    fillArtEllipse(ctx, pump, palette.waterEdge)
  } else {
    ctx.fillStyle = palette.curbTop
    ctx.fill(new Path2D(pennant), 'evenodd')
  }
  for (const direction of [-1, 1]) {
    const y = direction * benchOffset
    box(ctx, { ...bench, y }, palette.recess)
    box(ctx, { ...benchTop, y }, palette.trim)
  }
  ctx.restore()
}

function drawPlaza(ctx: CanvasRenderingContext2D, plaza: typeof PLAZAS[number], palette: Palette, night: boolean): void {
  const { x, y, w, h } = plaza
  const { frame, walkway, left, right, near, far, seam, pitch } = COURTYARD
  const center = { x: x + w * HALF, y: y + h * HALF }
  const plantXs = [x + left, x + w - right]
  const plantYs = [y + near, y + h - far]
  moldedBrick(ctx, { ...plaza, color: plaza.brick }, palette, night)
  box(ctx, { x: x + frame, y: center.y - walkway * HALF, w: w - frame - frame, h: walkway }, palette.plaza)
  box(ctx, { x: center.x - walkway * HALF, y: y + frame, w: walkway, h: h - frame - frame }, palette.plaza)
  ctx.fillStyle = palette.paving
  for (let tx = x + pitch; tx < x + w; tx += pitch) ctx.fillRect(tx, center.y - walkway * HALF, seam, walkway)
  for (let ty = y + pitch; ty < y + h; ty += pitch) ctx.fillRect(center.x - walkway * HALF, ty, walkway, seam)
  for (const px of plantXs) {
    for (const py of plantYs) planter(ctx, { x: px, y: py }, plaza.flower, palette, night)
  }
  plazaCenter(ctx, center, plaza.fountain, palette)
}

const LINKS = [
  { x: 418, y: 115, w: 76, h: 16 }, { x: 174, y: 285, w: 15, h: 54 },
  { x: 589, y: 285, w: 15, h: 62 }, { x: 204, y: 200, w: 26, h: 28 },
]
const SITE = {
  workpad: { x: 48, y: 48, w: 280, h: 159, color: '#ae9164' },
  apron: { x: 170, y: 128, w: 151, h: 67, color: '#b49a72' },
  slab: { x: 67, y: 152, w: 77, h: 46, color: '#92927b' },
  stock: [
    { x: 168, y: 157, w: 27, h: 26, color: '#bd654d' },
    { x: 176, y: 162, w: 23, h: 19, color: '#d38263' },
    { x: 206, y: 148, w: 34, h: 34, color: '#539894' },
    { x: 211, y: 151, w: 26, h: 27, color: '#64a7a1' },
    { x: 252, y: 152, w: 35, h: 29, color: '#c5ae62' },
    { x: 267, y: 155, w: 20, h: 19, color: '#e2be70' },
  ],
  fences: 'M51 123V52H279M325 88V132M52 169V204H195M235 204H325V173',
  posts: [
    { x: 51, y: 52 }, { x: 51, y: 88 }, { x: 51, y: 123 }, { x: 97, y: 52 }, { x: 143, y: 52 },
    { x: 189, y: 52 }, { x: 236, y: 52 }, { x: 279, y: 52 }, { x: 325, y: 88 }, { x: 325, y: 132 },
    { x: 52, y: 169 }, { x: 52, y: 204 }, { x: 97, y: 204 }, { x: 142, y: 204 }, { x: 195, y: 204 },
    { x: 235, y: 204 }, { x: 280, y: 204 }, { x: 325, y: 204 }, { x: 325, y: 173 },
  ],
  hazard: 6, railWidth: 4, railTop: 2, post: 3,
  lane: 'M204 188H318M250 140H318', laneWidth: 1.4, laneDash: 8,
  lights: [{ x: 69, y: 65 }, { x: 309, y: 127 }, { x: 300, y: 195 }],
}
const CRANE = {
  pivot: { x: 100, y: 171 }, yaw: -.30, rise: 48, loadRise: 25, reach: 300,
  firstBay: -49, bays: [
    { x: -49, w: 10 }, { x: -25, w: 13 }, { x: 0, w: 15 }, { x: 29, w: 13.5 },
    { x: 58, w: 12.5 }, { x: 88, w: 11 }, { x: 118, w: 10 }, { x: 147, w: 8.8 },
    { x: 178, w: 7.8 }, { x: 208, w: 6.8 }, { x: 240, w: 6 }, { x: 271, w: 4.6 }, { x: 300, w: 2 },
  ],
  footing: { x: 84, y: 175, w: 40, h: 25, color: '#8d946f' },
  pylonOutline: 'M84 161 110 158 120 186 94 192Z',
  pylon: 'M88 163 97 182 116 188 107 161ZM88 163 116 188M107 161 97 182M94 176 112 174',
  turret: { x: 0, y: 0, rx: 15, ry: 13 },
  collar: { x: -1, y: -1, rx: 10, ry: 9 },
  counterWeight: { x: -45, y: -7, w: 26, h: 14 },
  cabin: { x: 6, y: 3, w: 24, h: 14 },
  window: { x: 10, y: 5, w: 17, h: 8 },
  windowRibs: 'M14 5V13M22 5V13',
  trolley: { x: 213, y: -6, w: 22, h: 12 },
  trolleyTop: { x: 216, y: -3, w: 16, h: 6 },
  trolleyX: 225, cable: 'M0 0 6 28Q7 34 12 33L14 29M13 31 4 43M13 31 25 41',
  loadShadow: { x: 15, y: 41, rx: 21, ry: 15, alpha: .49 },
  load: [{ x: 3, y: 37, w: 27, h: 18, color: '#d4593f' }, { x: 6, y: 35, w: 19, h: 14, color: '#e5a950' }],
  rails: { shade: 6.4, face: 3.5, glint: 1.15, braces: 2.25, cable: 1.65 },
  tip: { x: 298, y: 0, rx: 3.2, ry: 3.2 },
}
const CRANE_DAY = {
  edge: '#664c31', steel: '#a16d2a', gold: '#eeb840', bright: '#ffe394', brace: '#c88c2e',
  glass: '#547e7d', hook: '#544d46', tip: '#dd7745', shadow: '#34413656',
}
const CRANE_NIGHT = {
  edge: '#3f3b41', steel: '#886137', gold: '#aa7d3d', bright: '#d2ac68', brace: '#957140',
  glass: '#cdbb83', hook: '#5f6267', tip: '#ffd395', shadow: '#0b1a305c',
}
type CranePalette = typeof CRANE_DAY

function jobSite(ctx: CanvasRenderingContext2D, palette: Palette, crane: CranePalette, night: boolean): void {
  for (const brick of [SITE.workpad, SITE.apron, SITE.slab, ...SITE.stock]) moldedBrick(ctx, brick, palette, night)
  const outline = new Path2D(SITE.fences)
  stroke(ctx, outline, crane.edge, SITE.railWidth)
  ctx.setLineDash([SITE.hazard, SITE.hazard])
  stroke(ctx, outline, crane.gold, SITE.railTop)
  ctx.setLineDash([SITE.laneDash, SITE.laneDash])
  stroke(ctx, new Path2D(SITE.lane), palette.trim, SITE.laneWidth)
  ctx.setLineDash([])
  for (const post of SITE.posts) fillArtEllipse(ctx, { ...post, rx: SITE.post, ry: SITE.post }, crane.steel)
}

function boomPaths(): { readonly rails: Path2D; readonly braces: Path2D } {
  const braces = new Path2D()
  const rails = new Path2D()
  for (const side of [-1, 1]) {
    rails.moveTo(CRANE.firstBay, side * CRANE.counterWeight.h * HALF)
    for (const bay of CRANE.bays) rails.lineTo(bay.x, side * bay.w)
  }
  let side = 1
  braces.moveTo(CRANE.firstBay, -CRANE.counterWeight.h * HALF)
  for (const bay of CRANE.bays) {
    braces.lineTo(bay.x, bay.w * side)
    braces.lineTo(bay.x, -bay.w * side)
    side = -side
  }
  rails.moveTo(CRANE.reach, -CRANE.tip.ry)
  rails.lineTo(CRANE.reach, CRANE.tip.ry)
  return { rails, braces }
}

function castCrane(ctx: CanvasRenderingContext2D, paths: ReturnType<typeof boomPaths>, crane: CranePalette): void {
  const cast = projectSunShadow(CRANE.pivot, CRANE.rise)
  ctx.save()
  const mast = new Path2D('M87 185 150 191 165 205 103 197Z')
  ctx.fillStyle = crane.shadow
  ctx.fill(mast)
  ctx.translate(cast.x, cast.y)
  ctx.rotate(CRANE.yaw)
  armShadow(ctx, paths, crane)
  ctx.restore()
}

function armShadow(ctx: CanvasRenderingContext2D, paths: ReturnType<typeof boomPaths>, crane: CranePalette): void {
  stroke(ctx, paths.braces, crane.shadow, CRANE.rails.braces)
  stroke(ctx, paths.rails, crane.shadow, CRANE.rails.shade)
  box(ctx, CRANE.counterWeight, crane.shadow)
  box(ctx, CRANE.cabin, crane.shadow)
  box(ctx, CRANE.trolley, crane.shadow)
}

function craneFrame(ctx: CanvasRenderingContext2D, paths: ReturnType<typeof boomPaths>, crane: CranePalette): void {
  const { rails } = CRANE
  ctx.fillStyle = crane.edge
  ctx.fill(new Path2D(CRANE.pylonOutline))
  stroke(ctx, new Path2D(CRANE.pylon), crane.brace, rails.braces)
  ctx.save()
  ctx.translate(CRANE.pivot.x, CRANE.pivot.y)
  fillArtEllipse(ctx, CRANE.turret, crane.edge)
  fillArtEllipse(ctx, CRANE.collar, crane.steel)
  ctx.rotate(CRANE.yaw)
  craneArm(ctx, paths, crane)
  ctx.restore()
}

function craneArm(ctx: CanvasRenderingContext2D, paths: ReturnType<typeof boomPaths>, crane: CranePalette): void {
  const { rails } = CRANE
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  stroke(ctx, paths.braces, crane.edge, rails.face)
  stroke(ctx, paths.braces, crane.brace, rails.braces)
  stroke(ctx, paths.rails, crane.edge, rails.shade)
  stroke(ctx, paths.rails, crane.gold, rails.face)
  stroke(ctx, paths.rails, crane.bright, rails.glint)
  box(ctx, CRANE.counterWeight, crane.steel)
  box(ctx, CRANE.cabin, crane.gold)
  box(ctx, CRANE.window, crane.glass)
  stroke(ctx, new Path2D(CRANE.windowRibs), crane.edge, 1)
  box(ctx, CRANE.trolley, crane.edge)
  box(ctx, CRANE.trolleyTop, crane.gold)
  fillArtEllipse(ctx, CRANE.tip, crane.tip)
}

function hoist(ctx: CanvasRenderingContext2D, palette: Palette, crane: CranePalette, night: boolean): void {
  const { pivot, trolleyX, yaw, loadRise, loadShadow } = CRANE
  const position = { x: pivot.x + Math.cos(yaw) * trolleyX, y: pivot.y + Math.sin(yaw) * trolleyX }
  const shadow = projectSunShadow(loadShadow, loadRise)
  ctx.save()
  ctx.translate(position.x, position.y)
  softArtShadow(ctx, { ...loadShadow, ...shadow }, night, loadShadow.alpha)
  stroke(ctx, new Path2D(CRANE.cable), crane.hook, CRANE.rails.cable)
  for (const brick of CRANE.load) moldedBrick(ctx, brick, palette, night)
  ctx.restore()
}

export const BRICK_PIVOT = CRANE.pivot
export const HOIST_OFFSET = CRANE.trolleyX

export function drawArmShadow(ctx: CanvasRenderingContext2D, night: boolean): void {
  armShadow(ctx, boomPaths(), night ? CRANE_NIGHT : CRANE_DAY)
}

export function drawMovingArm(ctx: CanvasRenderingContext2D, night: boolean): void {
  const crane = night ? CRANE_NIGHT : CRANE_DAY
  fillArtEllipse(ctx, CRANE.turret, crane.edge)
  fillArtEllipse(ctx, CRANE.collar, crane.steel)
  craneArm(ctx, boomPaths(), crane)
}

export function drawCargo(ctx: CanvasRenderingContext2D, night: boolean): void {
  const palette = night ? NIGHT : DAY
  const crane = night ? CRANE_NIGHT : CRANE_DAY
  softArtShadow(ctx, CRANE.loadShadow, night, CRANE.loadShadow.alpha)
  stroke(ctx, new Path2D(CRANE.cable), crane.hook, CRANE.rails.cable)
  for (const brick of CRANE.load) moldedBrick(ctx, brick, palette, night)
}

export function drawBlockStreets(ctx: CanvasRenderingContext2D, night: boolean, moving = false): void {
  const palette = night ? NIGHT : DAY
  const crane = night ? CRANE_NIGHT : CRANE_DAY
  ctx.save()
  baseplates(ctx, palette, night)
  streets(ctx, palette)
  for (const link of LINKS) box(ctx, link, palette.paving)
  for (const plaza of PLAZAS) drawPlaza(ctx, plaza, palette, night)
  jobSite(ctx, palette, crane, night)
  moldedBrick(ctx, CRANE.footing, palette, night)
  if (moving) {
    ctx.fillStyle = crane.edge
    ctx.fill(new Path2D(CRANE.pylonOutline))
    stroke(ctx, new Path2D(CRANE.pylon), crane.brace, CRANE.rails.braces)
  } else {
    const paths = boomPaths()
    castCrane(ctx, paths, crane)
    craneFrame(ctx, paths, crane)
    hoist(ctx, palette, crane, night)
  }
  for (const point of AVENUE_LIGHTS) light(ctx, point, palette, night)
  for (const point of SITE.lights) light(ctx, point, palette, night)
  ctx.restore()
}
