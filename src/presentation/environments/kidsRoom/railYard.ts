import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

interface Point {
  readonly x: number
  readonly y: number
}

interface Box extends Point {
  readonly w: number
  readonly h: number
}

interface TrackProfile {
  readonly knots: readonly Point[]
  readonly first: number
  readonly last: number
}

const BOARD = { width: 768, height: 512, panel: 128, tuftPitch: 16 }
export const MAIN_Y = 240
const TURNOUTS = {
  west: { x: 72, y: MAIN_Y },
  east: { x: 694, y: MAIN_Y },
  freight: { x: 122, y: MAIN_Y },
}
const TRACKS: readonly TrackProfile[] = [
  { knots: [{ x: -48, y: MAIN_Y }, { x: 816, y: MAIN_Y }], first: -48, last: 816 },
  {
    knots: [TURNOUTS.west, { x: 242, y: 89 }, { x: 524, y: 89 }, TURNOUTS.east],
    first: TURNOUTS.west.x, last: TURNOUTS.east.x,
  },
  {
    knots: [TURNOUTS.freight, { x: 319, y: 376 }, { x: 663, y: 376 }],
    first: TURNOUTS.freight.x, last: 663,
  },
]
const TRACK = {
  step: 4, sleeperStep: 16, sleeper: { x: -3.3, y: -16.5, w: 6.6, h: 33 },
  grit: { dot: 1, gap: 2, chip: 3 }, sleeperEnd: 2, grain: .75, tieJoint: 2.1, gauge: 9, railWidth: 4.5, railTop: 1.6,
  berm: 53, ballast: 41, inset: 34, sunOffset: { x: 2, y: 4 },
}
const HALF = .5
const SIDES = [-1, 1]
const SIGNALS = [
  { x: 81, y: 214, clear: true }, { x: 197, y: 337, clear: false },
  { x: 660, y: 198, clear: false }, { x: 579, y: 114, clear: true },
  { x: 646, y: 350, clear: true },
]
const SIGNAL = {
  halo: 23, lens: 3.2, pixel: 1.2, left: -4, size: 8,
  base: { x: -5, y: 0, w: 12, h: 6 }, post: { x: -1, y: -4, w: 2.6, h: 12 },
}
const BUMPER = { x: 657, y: 358, w: 8, h: 36 }
const PLATFORM = {
  deck: { x: 303, y: 171, w: 275, h: 40 }, curb: { x: 303, y: 205, w: 275, h: 4 },
  trim: { x: 308, y: 175, w: 265, h: 2 }, pitch: 9, seam: 1, shadowHeight: 7,
  lamps: [{ x: 314, y: 181 }, { x: 441, y: 181 }, { x: 565, y: 181 }],
}
const SHUNT_DECK = {
  deck: { x: 353, y: 400, w: 256, h: 34 }, curb: { x: 353, y: 400, w: 256, h: 4 },
  trim: { x: 358, y: 428, w: 246, h: 2 }, pitch: 9, seam: 1, shadowHeight: 7,
  lamps: [{ x: 365, y: 419 }, { x: 596, y: 419 }],
}
const TUFTS = {
  shift: 5, phaseX: 11, phaseY: 7, period: 13, accents: 5,
  shadow: 'M0 4 2 0 3 4 8 1 6 5Z', tip: 'M0 4 2 0 3 4 4 4Z',
}
const TREES = [
  { x: 125, y: 76, r: 21 }, { x: 158, y: 54, r: 27 }, { x: 194, y: 45, r: 16 },
  { x: 717, y: 68, r: 26 }, { x: 695, y: 104, r: 20 }, { x: 735, y: 109, r: 18 },
  { x: 98, y: 386, r: 25 }, { x: 63, y: 407, r: 20 }, { x: 124, y: 420, r: 17 },
  { x: 689, y: 431, r: 27 }, { x: 730, y: 460, r: 19 }, { x: 678, y: 469, r: 16 },
]
const TREE_SHADE = .52
const TREE_TIERS = [{ offset: 0, scale: 1 }, { offset: -.17, scale: .76 }, { offset: -.32, scale: .52 }]
const NEEDLES = 'M0 -1 .46 -.62 .8 -.56 .83 -.27 1 0 .81 .24 .71 .63 .34 .69 0 1 -.34 .72 -.72 .65 -.79 .32 -1 0 -.81 -.29 -.83 -.56 -.47 -.63Z'
const MOSS_BANKS = [
  { x: 146, y: 67, rx: 93, ry: 49 }, { x: 699, y: 84, rx: 63, ry: 62 },
  { x: 104, y: 402, rx: 88, ry: 63 }, { x: 688, y: 439, rx: 71, ry: 61 },
  { x: 416, y: 124, rx: 190, ry: 36 }, { x: 500, y: 314, rx: 154, ry: 44 },
]
const DAY = {
  felt: '#617e55', panel: '#334c382e', moss: '#7392504d', tuft: '#3d644c72', leaf: '#a4ac7072',
  berm: '#4f6648', ballast: '#9b8664', inset: '#ab9470', grit: '#7b674f65', bedShade: '#233c2d65',
  sleeperSide: '#674530', sleeper: '#b4885c', grain: '#ddba843e', iron: '#3c3834', steel: '#d6bbb0',
  platform: '#b38f68', curb: '#f2cc77', seam: '#71513c70', shade: '#29372b70',
  mount: '#374a48', green: '#c8e686', red: '#ff886b', metal: '#c7ad85', window: '#a7c5bf',
} as const
const NIGHT = {
  felt: '#2d4d49', panel: '#0e1d3268', moss: '#426c574d', tuft: '#203e4272', leaf: '#60775e83',
  berm: '#273f40', ballast: '#4c5050', inset: '#625c57', grit: '#333f4775', bedShade: '#0d25326c',
  sleeperSide: '#3f3236', sleeper: '#735b55', grain: '#b5977f48', iron: '#262932', steel: '#968e92',
  platform: '#725f57', curb: '#a38b64', seam: '#3f334267', shade: '#0d192a70',
  mount: '#253d48', green: '#d4ff91', red: '#ff9779', metal: '#b09871', window: '#e5bf76',
} as const
type Palette = Record<keyof typeof DAY, string>

function box(ctx: CanvasRenderingContext2D, shape: Box, color: string | CanvasGradient): void {
  ctx.fillStyle = color
  ctx.fillRect(shape.x, shape.y, shape.w, shape.h)
}

function ground(ctx: CanvasRenderingContext2D, palette: Palette): void {
  const { width, height, panel, tuftPitch } = BOARD
  ctx.fillStyle = palette.felt
  ctx.fillRect(0, 0, width, height)
  for (const bank of MOSS_BANKS) {
    const paint = ctx.createRadialGradient(bank.x, bank.y, 0, bank.x, bank.y, bank.rx)
    paint.addColorStop(0, palette.moss)
    paint.addColorStop(1, '#67865700')
    ctx.save()
    ctx.translate(bank.x, bank.y)
    ctx.scale(1, bank.ry / bank.rx)
    ctx.translate(-bank.x, -bank.y)
    fillArtEllipse(ctx, { ...bank, ry: bank.rx }, paint)
    ctx.restore()
  }
  ctx.fillStyle = palette.panel
  for (let x = 0; x < width; x += panel) ctx.fillRect(x, 0, 1, height)
  for (let y = 0; y < height; y += panel) ctx.fillRect(0, y, width, 1)
  const shadow = new Path2D(TUFTS.shadow)
  const tip = new Path2D(TUFTS.tip)
  for (let y = 0; y < height; y += tuftPitch) {
    for (let x = 0; x < width; x += tuftPitch) {
      const variant = (x * TUFTS.phaseX + y * TUFTS.phaseY) % TUFTS.period
      ctx.save()
      ctx.translate(x + variant % TUFTS.shift, y + variant % TUFTS.shift)
      ctx.fillStyle = palette.tuft
      ctx.fill(shadow)
      ctx.fillStyle = palette.leaf
      if (variant < TUFTS.accents) ctx.fill(tip)
      ctx.restore()
    }
  }
}

function sampleTrack({ knots }: TrackProfile, x: number): Point {
  const from = knots.findLast((point) => point.x <= x)
  const to = knots.find((point) => point.x > x)
  if (!from || !to) return { x, y: (from ?? to)?.y ?? MAIN_Y }
  const t = (x - from.x) / (to.x - from.x)
  const easing = { cubic: 3, twice: 2 }
  return { x, y: from.y + (to.y - from.y) * t * t * (easing.cubic - easing.twice * t) }
}

function direction(track: TrackProfile, x: number): number {
  const prev = sampleTrack(track, x - 1)
  const next = sampleTrack(track, x + 1)
  return Math.atan2(next.y - prev.y, next.x - prev.x)
}

function trackLine(track: TrackProfile, lateral = 0): Path2D {
  const path = new Path2D()
  for (let x = track.first; x <= track.last; x = Math.min(x + TRACK.step, track.last)) {
    const { y } = sampleTrack(track, x)
    const angle = direction(track, x)
    const nextX = x - Math.sin(angle) * lateral
    const nextY = y + Math.cos(angle) * lateral
    if (x === track.first) path.moveTo(nextX, nextY)
    else path.lineTo(nextX, nextY)
    if (x === track.last) break
  }
  return path
}

function stroke(ctx: CanvasRenderingContext2D, path: Path2D, color: string, width: number): void {
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke(path)
}

function ballast(ctx: CanvasRenderingContext2D, palette: Palette): void {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const track of TRACKS) {
    const line = trackLine(track)
    ctx.save()
    ctx.translate(TRACK.sunOffset.x, TRACK.sunOffset.y)
    stroke(ctx, line, palette.bedShade, TRACK.berm)
    ctx.restore()
    stroke(ctx, line, palette.berm, TRACK.berm)
    stroke(ctx, line, palette.ballast, TRACK.ballast)
    stroke(ctx, line, palette.inset, TRACK.inset)
  }
  const { dot, gap, chip } = TRACK.grit
  ctx.setLineDash([dot, gap, chip, gap])
  for (const track of TRACKS) {
    for (const side of SIDES) stroke(ctx, trackLine(track, side * TRACK.gauge * TRACK.sleeperEnd), palette.grit, TRACK.tieJoint)
  }
  ctx.setLineDash([])
}

function drawSleepers(ctx: CanvasRenderingContext2D, track: TrackProfile, palette: Palette): void {
  const shape = TRACK.sleeper
  for (let x = track.first; x <= track.last; x += TRACK.sleeperStep) {
    const { y } = sampleTrack(track, x)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(direction(track, x))
    box(ctx, { ...shape, x: shape.x + TRACK.sleeperEnd, y: shape.y + TRACK.sleeperEnd }, palette.sleeperSide)
    box(ctx, shape, palette.sleeper)
    box(ctx, { ...shape, x: shape.x + 1, w: TRACK.grain, h: shape.h - TRACK.sleeperEnd }, palette.grain)
    ctx.fillStyle = palette.iron
    for (const side of SIDES) ctx.fillRect(shape.x + 1, side * TRACK.gauge, TRACK.tieJoint, TRACK.tieJoint)
    ctx.restore()
  }
}

function railwork(ctx: CanvasRenderingContext2D, palette: Palette): void {
  ballast(ctx, palette)
  for (const track of TRACKS) drawSleepers(ctx, track, palette)
  for (const track of TRACKS) {
    for (const side of SIDES) {
      const line = trackLine(track, side * TRACK.gauge)
      stroke(ctx, line, palette.iron, TRACK.railWidth)
      stroke(ctx, line, palette.steel, TRACK.railTop)
    }
  }
  box(ctx, BUMPER, palette.iron)
  box(ctx, { ...BUMPER, x: BUMPER.x + 1, w: TRACK.railTop }, palette.steel)
  ctx.lineCap = 'butt'
}

function drawTree(ctx: CanvasRenderingContext2D, tree: Point & { readonly r: number }, night: boolean, needles: Path2D): void {
  const { x, y, r } = tree
  softArtShadow(ctx, { x: x + r * HALF, y: y + r * HALF, rx: r, ry: r }, night, TREE_SHADE)
  const base = { x: 0, y: 0, rx: 1, ry: 1 }
  const paint = reliefFill(ctx, base, { albedo: '#4a7850', finish: 'leaf' }, night)
  for (const tier of TREE_TIERS) {
    ctx.save()
    ctx.translate(x + r * tier.offset, y + r * tier.offset)
    ctx.scale(r * tier.scale, r * tier.scale)
    ctx.fillStyle = paint
    ctx.fill(needles)
    ctx.restore()
  }
}

function lens(ctx: CanvasRenderingContext2D, point: Point, color: string, night: boolean): void {
  const { x, y } = point
  if (night) {
    const pool = ctx.createRadialGradient(x, y, 0, x, y, SIGNAL.halo)
    pool.addColorStop(0, `${color}77`)
    pool.addColorStop(1, `${color}00`)
    fillArtEllipse(ctx, { x, y, rx: SIGNAL.halo, ry: SIGNAL.halo }, pool)
  }
  fillArtEllipse(ctx, { x, y, rx: SIGNAL.lens, ry: SIGNAL.lens }, color)
  fillArtEllipse(ctx, { x: x - 1, y: y - 1, rx: SIGNAL.pixel, ry: SIGNAL.pixel }, '#fff7cc')
}

function drawSignal(ctx: CanvasRenderingContext2D, signal: typeof SIGNALS[number], palette: Palette, night: boolean): void {
  ctx.save()
  ctx.translate(signal.x, signal.y)
  box(ctx, SIGNAL.base, palette.shade)
  box(ctx, SIGNAL.post, palette.metal)
  fillArtEllipse(ctx, { x: 0, y: SIGNAL.left, rx: SIGNAL.size * HALF, ry: SIGNAL.size * HALF }, palette.mount)
  lens(ctx, { x: 0, y: SIGNAL.left }, signal.clear ? palette.green : palette.red, night)
  ctx.restore()
}

function platforms(ctx: CanvasRenderingContext2D, palette: Palette, night: boolean): void {
  for (const { deck, curb, trim, pitch, seam, shadowHeight, lamps } of [PLATFORM, SHUNT_DECK]) {
    box(ctx, { ...deck, x: deck.x + shadowHeight, y: deck.y + shadowHeight }, palette.shade)
    box(ctx, deck, palette.platform)
    ctx.fillStyle = palette.seam
    for (let x = deck.x + pitch; x < deck.x + deck.w; x += pitch) ctx.fillRect(x, deck.y, seam, deck.h)
    box(ctx, trim, palette.metal)
    box(ctx, curb, palette.curb)
    for (const lamp of lamps) lens(ctx, lamp, '#ffdd96', night)
  }
}

const ENGINE = {
  origin: { x: 427, y: MAIN_Y },
  undercarriage: 'M-4 -20H135L153 -11V11L135 20H-4Z',
  fenders: 'M18 -22H111Q118 -22 118 -17H18ZM18 22H111Q118 22 118 17H18Z',
  body: { x: 28, y: -16, w: 103, h: 32, r: 13 },
  smokebox: { x: 108, y: -16, w: 30, h: 32, r: 7 },
  smokeboxBands: [{ x: 111 }, { x: 119 }, { x: 128 }], band: { y: -15, w: 2, h: 30 },
  boilerBands: [{ x: 48 }, { x: 87 }],
  cab: { x: -5, y: -23, w: 48, h: 46, r: 6 },
  roofBevel: { x: -2, y: -21, w: 43, h: 41, r: 5 },
  roofSeams: 'M2 -16H35M2 16H35M13 -19V19M36 -15V15',
  glass: [{ x: 0, y: -17, w: 7, h: 9 }, { x: 0, y: 8, w: 7, h: 9 }],
  pipe: 'M37 -11H90Q99 -11 99 -6V-3M40 11H76Q84 11 84 6',
  wheels: [{ x: 36 }, { x: 61 }, { x: 86 }, { x: 113 }],
  wheel: { x: -8, y: -20, w: 16, h: 7, r: 2.3 },
  rods: 'M31 -21H91M31 21H91',
  stack: { x: 119, y: 0, rx: 12, ry: 12 },
  stackCap: { x: 118, y: -1, rx: 8, ry: 8 },
  stackHole: { x: 118, y: -1, rx: 5.5, ry: 5.5 },
  bell: { x: 66, y: 0, rx: 7, ry: 7 },
  bellCap: { x: 65, y: -1, rx: 4, ry: 4 },
  lamp: { x: 140, y: 0 },
  pilot: 'M139 -19 154 -11 163 -5 163 5 154 11 139 19Z',
  pilotRibs: 'M143 -11 159 -3M143 -6 159 -1M143 0H160M143 6 159 1M143 11 159 3',
  shadow: { x: 82, y: 10, rx: 104, ry: 33, alpha: .68 },
  thin: 1.6, pipeWidth: 2.1,
}
const WAGON = {
  coupler: { x: -9, y: -2, w: 14, h: 4 },
  chassis: { x: 0, y: -17, w: 61, h: 34, r: 4 },
  deck: { x: 2, y: -15, w: 57, h: 30, r: 3 },
  belly: { x: 3, y: -12, w: 55, h: 24, r: 3 },
  slats: 'M4 -11H56M4 11H56M18 -11V11M43 -11V11',
  coal: [{ x: 12, y: -6, angle: 0 }, { x: 23, y: 4, angle: .35 }, { x: 25, y: -7, angle: .62 },
    { x: 35, y: 5, angle: .2 }, { x: 40, y: -4, angle: .45 }, { x: 50, y: 2, angle: -.32 }],
  coalChip: 'M-8 -4 -3 -6 5 -5 8 2 4 6 -4 4Z',
  coalFacet: 'M-8 -4 -3 -6 5 -5 2 0 -3 1Z',
  crates: [{ x: 5, y: -9, w: 21, h: 18 }, { x: 30, y: -9, w: 25, h: 18 }],
  crateStraps: 'M8 -10V10M22 -10V10M33 -10V10M51 -10V10',
  shadow: { x: 32, y: 6, rx: 41, ry: 25, alpha: .65 },
}
const CONSIST = [{ x: 360, coal: true, color: '#8a573c' }, { x: 293, coal: false, color: '#498780' }]

function roundBox(ctx: CanvasRenderingContext2D, part: Box & { readonly r: number }, color: string | CanvasGradient): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(part.x, part.y, part.w, part.h, part.r)
  ctx.fill()
}

function bodyPaint(ctx: CanvasRenderingContext2D, shape: Box, color: string, night: boolean): CanvasGradient {
  return reliefFill(ctx, { x: shape.x + shape.w * HALF, y: shape.y + shape.h * HALF, rx: shape.w * HALF, ry: shape.h * HALF },
    { albedo: color, finish: 'skin' }, night)
}

function pathFill(ctx: CanvasRenderingContext2D, path: string, color: string): void {
  ctx.fillStyle = color
  ctx.fill(new Path2D(path))
}

function drawCoal(ctx: CanvasRenderingContext2D, palette: Palette): void {
  const chip = new Path2D(WAGON.coalChip)
  const face = new Path2D(WAGON.coalFacet)
  for (const lump of WAGON.coal) {
    ctx.save()
    ctx.translate(lump.x, lump.y)
    ctx.rotate(lump.angle)
    ctx.fillStyle = palette.iron
    ctx.fill(chip)
    ctx.fillStyle = palette.mount
    ctx.fill(face)
    ctx.restore()
  }
}

function drawWagon(ctx: CanvasRenderingContext2D, wagon: typeof CONSIST[number], palette: Palette, night: boolean): void {
  ctx.save()
  ctx.translate(wagon.x, MAIN_Y)
  softArtShadow(ctx, WAGON.shadow, night, WAGON.shadow.alpha)
  box(ctx, WAGON.coupler, palette.iron)
  roundBox(ctx, WAGON.chassis, palette.iron)
  roundBox(ctx, WAGON.deck, bodyPaint(ctx, WAGON.deck, wagon.color, night))
  roundBox(ctx, WAGON.belly, palette.shade)
  stroke(ctx, new Path2D(WAGON.slats), palette.metal, 1)
  if (wagon.coal) drawCoal(ctx, palette)
  else {
    for (const crate of WAGON.crates) box(ctx, crate, bodyPaint(ctx, crate, '#ca9c61', night))
    stroke(ctx, new Path2D(WAGON.crateStraps), palette.curb, ENGINE.thin)
  }
  ctx.restore()
}

function drawBoiler(ctx: CanvasRenderingContext2D, palette: Palette, night: boolean): void {
  roundBox(ctx, ENGINE.body, bodyPaint(ctx, ENGINE.body, '#b45132', night))
  roundBox(ctx, ENGINE.smokebox, bodyPaint(ctx, ENGINE.smokebox, '#45474c', night))
  for (const { x } of ENGINE.boilerBands) box(ctx, { ...ENGINE.band, x }, palette.metal)
  for (const { x } of ENGINE.smokeboxBands) box(ctx, { ...ENGINE.band, x }, palette.steel)
  stroke(ctx, new Path2D(ENGINE.pipe), palette.metal, ENGINE.pipeWidth)
  fillArtEllipse(ctx, ENGINE.bell, palette.iron)
  fillArtEllipse(ctx, ENGINE.bellCap, palette.curb)
  fillArtEllipse(ctx, ENGINE.stack, palette.iron)
  fillArtEllipse(ctx, ENGINE.stackCap, reliefFill(ctx, ENGINE.stackCap, { albedo: '#45565b', finish: 'stone' }, night))
  fillArtEllipse(ctx, ENGINE.stackHole, '#20262d')
}

function drawEngine(ctx: CanvasRenderingContext2D, palette: Palette, night: boolean): void {
  ctx.save()
  ctx.translate(ENGINE.origin.x, ENGINE.origin.y)
  softArtShadow(ctx, ENGINE.shadow, night, ENGINE.shadow.alpha)
  box(ctx, WAGON.coupler, palette.iron)
  pathFill(ctx, ENGINE.undercarriage, palette.iron)
  pathFill(ctx, ENGINE.fenders, flatArtColor('#815138', night))
  pathFill(ctx, ENGINE.pilot, flatArtColor('#b45132', night))
  stroke(ctx, new Path2D(ENGINE.pilotRibs), palette.metal, ENGINE.thin)
  for (const { x } of ENGINE.wheels) {
    roundBox(ctx, { ...ENGINE.wheel, x: x + ENGINE.wheel.x }, palette.iron)
    roundBox(ctx, { ...ENGINE.wheel, y: -ENGINE.wheel.y - ENGINE.wheel.h, x: x + ENGINE.wheel.x }, palette.iron)
  }
  stroke(ctx, new Path2D(ENGINE.rods), palette.metal, ENGINE.thin)
  drawBoiler(ctx, palette, night)
  roundBox(ctx, ENGINE.cab, palette.iron)
  roundBox(ctx, ENGINE.roofBevel, bodyPaint(ctx, ENGINE.roofBevel, '#638055', night))
  stroke(ctx, new Path2D(ENGINE.roofSeams), palette.mount, ENGINE.thin)
  for (const window of ENGINE.glass) box(ctx, window, palette.window)
  lens(ctx, ENGINE.lamp, '#ffe3a6', night)
  ctx.restore()
}

export function drawRailYard(ctx: CanvasRenderingContext2D, night: boolean, moving = false): void {
  const palette = night ? NIGHT : DAY
  ctx.save()
  ground(ctx, palette)
  const needles = new Path2D(NEEDLES)
  for (const tree of TREES) drawTree(ctx, tree, night, needles)
  platforms(ctx, palette, night)
  railwork(ctx, palette)
  if (!moving) {
    for (const wagon of CONSIST) drawWagon(ctx, wagon, palette, night)
    drawEngine(ctx, palette, night)
  }
  for (const signal of SIGNALS) drawSignal(ctx, signal, palette, night)
  ctx.restore()
}
