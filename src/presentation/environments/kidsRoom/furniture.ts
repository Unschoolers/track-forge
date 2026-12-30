import { raisedCutout } from '../raisedCutout'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'
import { paintPillow } from './fortArt'

export { drawFort } from './fortArt'
export { drawLaundry } from './laundryArt'

const CAST_OPACITY = .67
const DETAIL_WIDTH = .85
const WARM_HIGHLIGHT = 'rgba(255,226,173,.52)'
const BED_LIFT = { mattress: 3.4, quilt: 5.8, hem: 2.9, patch: 1.9, post: 4.6 }
const DESK_LIFT = { book: 3.8, page: 1.6, corner: 2.9, tray: 4.3, lamp: 5.1 }
const STAR_FORM = 'M 0 -4 L 1.1 -1.2 4 -.9 1.8 1 2.5 3.8 0 2.3 -2.5 3.8 -1.8 1 -4 -.9 -1.1 -1.2 Z'
const BED_CAST = { x: 5, y: 9, rx: 59, ry: 55 }
const BED_CAVITY = { x: 0, y: 15, rx: 40, ry: 33 }
const BED_CAVITY_CORE_STOP = .63
const BED_FRAME = 'M -36 -39 Q -36 -43 -31 -43 H 31 Q 36 -43 36 -39 V 25 Q 36 30 31 30 H -31 Q -36 30 -36 25 Z'
const BED_MATTRESS = 'M -28 -37 Q -32 -37 -32 -33 V 20 Q -32 25 -26 25 H 26 Q 32 25 32 20 V -33 Q 32 -37 26 -37 Z'
const BED_EDGE = 'M -34 22 Q -33 26 -28 27 H 28 Q 33 26 34 22'
const BED_GRAIN = 'M -34 -39 Q -1 -41 33 -39 M -34 -33 Q -33 -11 -34 12 M 34 -32 Q 32 -10 34 15 M -26 28 Q -8 27 8 28 T 27 28'
const BED_TOP = { x: 0, y: -6, rx: 35, ry: 38 }
const BED_POSTS = [
  { x: -36, y: -36 }, { x: 36, y: -36 }, { x: -36, y: 30 }, { x: 36, y: 30 },
]
const POST_BOX = { x: -6.7, y: -6.7, width: 13.4, height: 13.4, radius: 2.4 }
const POST_GRAIN = 'M -4.5 4 V -3 Q -4.5 -4.5 -3 -4.5 H 4 M -2.5 1 Q -.4 -1.9 2 -1 Q 3.6 0 1.2 1.6 Q -.5 2.9 -2.5 1'
const NIGHTLIGHT = { x: 32, y: 20, rx: 11, ry: 11 }
const NIGHTLIGHT_SPILL = { x: 31, y: 29, rx: 28, ry: 29 }
const NIGHTLIGHT_HALO_STOP = .42
const NIGHTLIGHT_STAR_ANGLE = .22
const EYE_WIDTH = 1.35
const EYE_HEIGHT = .95
const EYE_GLOW = { rx: 7, ry: 5 }
const PUPIL = { rx: .45, ry: .58 }
const EYE_SPACING = 3.3
const QUILT_STARS = [
  { x: -21, y: -6, size: .95, angle: .28 },
  { x: -5, y: -13, size: .73, angle: -.35 },
  { x: 14, y: -12, size: .83, angle: .36 },
  { x: 24, y: 1, size: .62, angle: -.33 },
  { x: -12, y: 8, size: .58, angle: .44 },
  { x: -21, y: 22, size: .62, angle: -.65 },
  { x: 16, y: 22, size: .76, angle: .11 },
]
const QUILT_PATCH = { x: 6, y: 4, rx: 4, ry: 4, angle: -.47, size: 1.95 }
const PATCH_EDGE = .55
const QUILT_FOLDS = 'M -33 -12 Q -9 -25 2 -14 T 34 -12 M -34 -5 Q -24 -11 -14 -5 T 5 -3 M 12 -5 Q 24 -1 34 -8 M -32 8 Q -15 3 -5 12 Q 7 17 17 12 T 34 12 M -27 20 Q -17 15 -10 21 M 0 20 Q 18 29 34 16'
const QUILT_FOLD_HIGHLIGHT_OFFSET = -1.5
const QUILT_STITCH_LENGTH = 1.3
const QUILT_STITCH_GAP = 1.85
const QUILT_THREADS = [QUILT_STITCH_LENGTH, QUILT_STITCH_GAP]

interface BedPlan {
  readonly wood: string
  readonly cover: string
  readonly sheets: string
  readonly quilt: string
  readonly turnback: string
  readonly pillows: Parameters<typeof paintPillow>[1][]
  readonly peeker: { x: number; y: number }
  readonly lampSide: number
}

const NAVY_BED: BedPlan = {
  wood: '#ac754b', cover: '#657dbf', sheets: '#dbb6a2',
  quilt: 'M -33 -17 Q -21 -24 0 -20 Q 22 -21 33 -18 L 32 15 Q 19 21 10 28 Q -1 34 -12 24 Q -26 19 -33 23 Z',
  turnback: 'M -33 16 Q -22 12 -12 17 Q 0 29 10 22 Q 25 11 32 9 L 32 15 Q 19 21 10 28 Q -1 34 -12 24 Q -26 19 -33 23 Z',
  pillows: [
    { x: -15, y: -27, angle: -.06, scale: 1.02, color: '#f2d7b1' },
    { x: 14, y: -27, angle: .08, scale: .97, color: '#dad2e8' },
  ],
  peeker: { x: -11, y: 36 }, lampSide: 1,
}
const BED_PLANS: readonly BedPlan[] = [
  NAVY_BED,
  {
    wood: '#94604e', cover: '#b67792', sheets: '#f4ceb1',
    quilt: 'M -32 -16 Q -11 -17 5 -13 L 33 -20 L 33 6 Q 20 12 9 21 Q -4 23 -9 34 Q -23 39 -33 28 Z',
    turnback: 'M -33 24 Q -17 34 -12 26 Q -7 17 6 16 Q 23 8 33 0 L 33 6 Q 20 12 9 21 Q -4 23 -9 34 Q -23 39 -33 28 Z',
    pillows: [{ x: 0, y: -27, angle: -.14, scale: 1.28, color: '#f3c68c' }],
    peeker: { x: 15, y: 35 }, lampSide: -1,
  },
  {
    wood: '#ba8a58', cover: '#467f84', sheets: '#b4c7ae',
    quilt: 'M -33 -20 Q -25 -23 -14 -18 Q 4 -14 33 -18 L 33 29 Q 23 37 10 27 Q 3 19 -7 18 Q -21 15 -33 8 Z',
    turnback: 'M -33 2 Q -23 10 -8 12 Q 5 12 11 21 Q 23 32 33 23 L 33 29 Q 23 37 10 27 Q 3 19 -7 18 Q -21 15 -33 8 Z',
    pillows: [
      { x: -15, y: -27, angle: -.25, scale: .91, color: '#edca9d' },
      { x: 13, y: -25, angle: .17, scale: 1.01, color: '#a0c4c2' },
      { x: 2, y: -24, angle: .43, scale: .59, color: '#e8ad9a' },
    ],
    peeker: { x: -13, y: 33 }, lampSide: 1,
  },
  {
    wood: '#8c6760', cover: '#7774b6', sheets: '#d5a89a',
    quilt: 'M -32 -23 Q -20 -20 -11 -24 Q 10 -28 33 -21 L 33 13 Q 21 9 13 16 Q 2 22 -7 15 Q -20 12 -33 16 Z',
    turnback: 'M -33 11 Q -20 6 -7 10 Q 4 16 13 11 Q 25 4 33 8 L 33 13 Q 21 9 13 16 Q 2 22 -7 15 Q -20 12 -33 16 Z',
    pillows: [
      { x: -14, y: -29, angle: -.13, scale: .97, color: '#cab6d2' },
      { x: 14, y: -29, angle: .11, scale: .94, color: '#f2ce9e' },
    ],
    peeker: { x: 2, y: 34 }, lampSide: -1,
  },
]

function paintBedFrame(ctx: CanvasRenderingContext2D, plan: BedPlan, night: boolean): void {
  const cavity = ctx.createRadialGradient(BED_CAVITY.x, BED_CAVITY.y, 0, BED_CAVITY.x, BED_CAVITY.y, BED_CAVITY.rx)
  cavity.addColorStop(0, '#10162b')
  cavity.addColorStop(BED_CAVITY_CORE_STOP, night ? 'rgba(12,18,42,.99)' : 'rgba(18,20,44,.96)')
  cavity.addColorStop(1, 'rgba(17,21,42,0)')
  fillArtEllipse(ctx, BED_CAVITY, cavity)
  ctx.fillStyle = reliefFill(ctx, BED_TOP, { albedo: plan.wood, finish: 'stone' }, night)
  ctx.fill(new Path2D(BED_FRAME))
  ctx.strokeStyle = flatArtColor('#624241', night)
  ctx.lineWidth = 3.4
  ctx.stroke(new Path2D(BED_EDGE))
  ctx.strokeStyle = WARM_HIGHLIGHT
  ctx.lineWidth = DETAIL_WIDTH
  ctx.stroke(new Path2D(BED_GRAIN))
  const mattress = new Path2D(BED_MATTRESS)
  ctx.fillStyle = reliefFill(ctx, BED_TOP, { albedo: plan.sheets, finish: 'cloth' }, night)
  raisedCutout(ctx, BED_LIFT.mattress, night, () => ctx.fill(mattress))
  ctx.strokeStyle = 'rgba(252,242,217,.48)'
  ctx.stroke(mattress)
}

function paintQuiltPatch(ctx: CanvasRenderingContext2D, star: Path2D, night: boolean): void {
  const { x, y, rx, ry, angle, size } = QUILT_PATCH
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(size, size)
  ctx.fillStyle = reliefFill(ctx, { x: 0, y: 0, rx, ry }, { albedo: '#f1ca86', finish: 'cloth' }, night)
  raisedCutout(ctx, BED_LIFT.patch, night, () => ctx.fill(star))
  ctx.lineWidth = PATCH_EDGE
  ctx.strokeStyle = flatArtColor('#b67570', night)
  ctx.stroke(star)
  ctx.restore()
}

function paintBlanket(ctx: CanvasRenderingContext2D, plan: BedPlan, night: boolean): void {
  ctx.save()
  const quilt = new Path2D(plan.quilt)
  softArtShadow(ctx, { x: 3, y: 15, rx: 40, ry: 23 }, night, CAST_OPACITY)
  ctx.fillStyle = reliefFill(ctx, BED_TOP, { albedo: plan.cover, finish: 'cloth' }, night)
  raisedCutout(ctx, BED_LIFT.quilt, night, () => ctx.fill(quilt))
  ctx.clip(quilt)
  ctx.strokeStyle = 'rgba(40,28,62,.32)'
  ctx.lineWidth = 3
  ctx.stroke(new Path2D(QUILT_FOLDS))
  ctx.save()
  ctx.translate(0, QUILT_FOLD_HIGHLIGHT_OFFSET)
  ctx.strokeStyle = 'rgba(213,232,251,.25)'
  ctx.lineWidth = DETAIL_WIDTH
  ctx.stroke(new Path2D(QUILT_FOLDS))
  ctx.restore()
  const star = new Path2D(STAR_FORM)
  ctx.fillStyle = flatArtColor('#e8cf9b', night)
  for (const motif of QUILT_STARS) {
    ctx.save()
    ctx.translate(motif.x, motif.y)
    ctx.scale(motif.size, motif.size)
    ctx.rotate(motif.angle)
    ctx.fill(star)
    ctx.restore()
  }
  ctx.fillStyle = reliefFill(ctx, { x: 0, y: 20, rx: 31, ry: 8 }, { albedo: '#d29ca1', finish: 'cloth' }, night)
  const hem = new Path2D(plan.turnback)
  raisedCutout(ctx, BED_LIFT.hem, night, () => ctx.fill(hem))
  ctx.lineWidth = DETAIL_WIDTH
  ctx.strokeStyle = WARM_HIGHLIGHT
  ctx.stroke(hem)
  paintQuiltPatch(ctx, star, night)
  ctx.strokeStyle = 'rgba(255,220,199,.67)'
  ctx.lineWidth = 1.4
  ctx.setLineDash(QUILT_THREADS)
  ctx.stroke(quilt)
  ctx.restore()
}

function paintBedPosts(ctx: CanvasRenderingContext2D, grain: string, night: boolean): void {
  const top = new Path2D()
  top.roundRect(POST_BOX.x, POST_BOX.y, POST_BOX.width, POST_BOX.height, POST_BOX.radius)
  for (const post of BED_POSTS) {
    ctx.save()
    ctx.translate(post.x, post.y)
    softArtShadow(ctx, { x: 3, y: 4, rx: 11, ry: 13 }, night, CAST_OPACITY)
    ctx.fillStyle = reliefFill(ctx, { x: 0, y: 0, rx: 7, ry: 7 }, { albedo: grain, finish: 'stone' }, night)
    raisedCutout(ctx, BED_LIFT.post, night, () => ctx.fill(top))
    ctx.strokeStyle = WARM_HIGHLIGHT
    ctx.lineWidth = DETAIL_WIDTH
    ctx.stroke(new Path2D(POST_GRAIN))
    ctx.restore()
  }
}

function paintBedLamp(ctx: CanvasRenderingContext2D, side: number, night: boolean): void {
  const lamp = { ...NIGHTLIGHT, x: NIGHTLIGHT.x * side }
  const pool = { ...NIGHTLIGHT_SPILL, x: NIGHTLIGHT_SPILL.x * side }
  if (night) {
    const glow = ctx.createRadialGradient(lamp.x, lamp.y, 0, pool.x, pool.y, pool.rx)
    glow.addColorStop(0, 'rgba(255,181,105,.67)')
    glow.addColorStop(NIGHTLIGHT_HALO_STOP, 'rgba(245,151,95,.29)')
    glow.addColorStop(1, 'rgba(219,121,105,0)')
    fillArtEllipse(ctx, pool, glow)
  }
  fillArtEllipse(ctx, { ...lamp, rx: 5.1, ry: 4.5 }, flatArtColor('#a66d5b', night))
  ctx.save()
  ctx.translate(lamp.x, lamp.y)
  ctx.rotate(NIGHTLIGHT_STAR_ANGLE * side)
  ctx.fillStyle = night ? '#fff2bf' : '#eec783'
  ctx.fill(new Path2D(STAR_FORM))
  ctx.restore()
}

function paintPeeker(ctx: CanvasRenderingContext2D, peeker: BedPlan['peeker'], night: boolean): void {
  if (night) {
    const glow = ctx.createRadialGradient(peeker.x, peeker.y, 0, peeker.x, peeker.y, EYE_GLOW.rx)
    glow.addColorStop(0, 'rgba(144,203,138,.43)')
    glow.addColorStop(1, 'rgba(144,203,138,0)')
    fillArtEllipse(ctx, { ...peeker, ...EYE_GLOW }, glow)
  }
  for (const x of [peeker.x - EYE_SPACING, peeker.x + EYE_SPACING]) {
    fillArtEllipse(ctx, { x, y: peeker.y, rx: EYE_WIDTH, ry: EYE_HEIGHT }, night ? '#e9ffab' : '#cfce92')
    fillArtEllipse(ctx, { x, y: peeker.y, ...PUPIL }, '#182336')
  }
}

export function drawBed(ctx: CanvasRenderingContext2D, variant: number, night: boolean, moving = false): void {
  const plan = BED_PLANS[variant] ?? NAVY_BED
  ctx.save()
  softArtShadow(ctx, BED_CAST, night, CAST_OPACITY)
  paintBedFrame(ctx, plan, night)
  for (const pillow of plan.pillows) paintPillow(ctx, pillow, night)
  if (!moving) drawBedCover(ctx, variant, night)
  paintBedLamp(ctx, plan.lampSide, night)
  if (!moving) paintPeeker(ctx, plan.peeker, night)
  ctx.restore()
}

const DESK_CAST = { x: 6, y: 8, rx: 58, ry: 52 }
const DESK_TOP = { x: 0, y: 0, rx: 44, ry: 37 }
const DESK_SURFACE = 'M -35 -39 H 35 Q 44 -39 44 -30 V 28 Q 44 36 35 36 H -35 Q -44 36 -44 28 V -30 Q -44 -39 -35 -39 Z'
const DESK_BEVEL = 'M -39 29 Q -39 34 -33 34 H 34 Q 41 34 42 29 M -42 24 V -29 Q -42 -37 -35 -37 H 34'
const DESK_GRAIN = 'M -40 -26 Q -31 -29 -10 -27 Q 11 -25 39 -30 M -38 -15 Q -17 -18 4 -14 T 41 -16 M -42 -2 Q -18 0 -2 -2 Q 13 -5 40 -3 M -38 16 Q -12 13 13 17 T 41 16 M -40 28 Q -17 32 1 29 T 40 29'
const DESK_EDGE_OFFSET = 4
const BOOK_PAGE = 'M -23 -28 Q 1 -31 22 -27 Q 21 -3 23 25 Q 2 28 -23 25 Z'
const BOOK_PAGES = 'M -23 -26 Q 4 -29 23 -26 L 24 28 Q -3 32 -23 28 Z'
const BOOK_COVER = 'M -24 -29 Q -4 -32 23 -28 L 25 30 Q -4 34 -25 29 Z'
const PAPER = { x: 0, y: 0, rx: 24, ry: 29 }
const PAPER_RELIEF_DEPTH = .23
const PAPER_CURL = 'M 13 26 Q 17 23 16 19 Q 20 20 23 25 Z'
const PAPER_CURL_RELIEF = { x: 18, y: 23, rx: 6, ry: 4 }
const PAPER_RULE = 'M -16 -24 L -16 23 M -13 20 Q 6 19 20 20 M -12 23 Q 1 22 17 23'
const BOOK_BINDING = { firstHole: -24, lastHole: 24, holeSpacing: 6 }
const BINDER_RING = 'M -20 -.7 Q -28 -2.8 -27 .4 Q -25 2.9 -20 1'
const BINDER_GLEAM = 'M -26.5 -.1 Q -25.4 -1.1 -22.3 -.55'
const BINDER_WIDTH = 1.5
const PAGE_ILLUSTRATION = {
  mountain: [
    { path: 'M -13 9 L -3 -10 -1 -7 5 -17 12 -3 18 -9 21 8 Z', color: '#829bbd' },
    { path: 'M -13 9 L -3 -10 -6 2 3 1 0 8 M 2 -11 L 5 -17 9 -9 5 -12 Z', color: '#d3e0e4' },
    { path: 'M -15 7 Q -2 0 7 8 Q 11 11 21 6 L 20 17 Q 4 16 -15 18 Z', color: '#8db779' },
    { path: 'M -12 11 Q -3 10 -1 13 Q 2 16 9 14 Q 14 13 16 16 L 14 18 Q 4 17 1 18 Q -4 18 -7 15 Z', color: '#66acc9' },
    { path: 'M 10 -20 Q 16 -24 19 -19 Q 22 -14 16 -13 Q 10 -13 10 -20 Z', color: '#edb55d' },
    { path: 'M -13 -17 Q -9 -22 -5 -19 Q -2 -20 0 -17 Q -8 -16 -13 -17 Z', color: '#aebbd2' },
  ],
  rocket: [
    { path: 'M 0 -21 Q 15 -23 19 -12 Q 24 7 17 17 Q 1 22 -12 15 Q -20 -3 -12 -15 Q -6 -22 0 -21 Z', color: '#8d8fc5' },
    { path: 'M -8 11 Q -7 1 0 2 Q 6 8 -2 16 L -3 10 L -8 15 Z', color: '#edaf6f' },
    { path: 'M -5 3 Q -5 -5 13 -16 Q 19 -4 8 7 Z', color: '#e1d9b4' },
    { path: 'M 6 -12 L 13 -16 Q 16 -10 14 -7 Z M -4 -2 Q -8 -3 -10 1 L -6 5 Z M 8 6 Q 10 11 5 12 L 1 8 Z', color: '#dc7d7d' },
    { path: 'M 4 -7 Q 10 -11 11 -6 Q 13 -2 8 -1 Q 3 -1 4 -7 Z', color: '#73b1c9' },
    { path: 'M -10 -12 L -6 -8 -9 -9 -12 -6 -11 -10 Z M 14 7 L 16 10 19 9 17 12 18 15 15 13 12 14 13 11 Z M 1 -17 L 2 -14 4 -13 1 -12 -1 -14 Z', color: '#f3d186' },
  ],
  rainbow: [
    { path: 'M -14 7 Q -15 -17 3 -20 Q 21 -19 21 6 L 17 6 Q 17 -15 3 -15 Q -10 -13 -10 7 Z', color: '#d67d9e' },
    { path: 'M -10 7 Q -10 -13 3 -15 Q 17 -15 17 6 L 13 7 Q 14 -10 3 -10 Q -7 -10 -7 7 Z', color: '#f3be7d' },
    { path: 'M -7 7 Q -7 -10 3 -10 Q 14 -10 13 7 L 9 7 Q 10 -6 3 -6 Q -4 -5 -4 7 Z', color: '#87b3ad' },
    { path: 'M -14 9 Q -3 2 7 11 Q 13 12 21 9 L 19 16 Q -1 18 -14 17 Z', color: '#8bb782' },
    { path: 'M -15 -14 Q -12 -18 -9 -16 Q -7 -18 -5 -16 Q -5 -13 -15 -14 Z M 13 -22 Q 15 -25 17 -23 Q 21 -25 22 -20 Q 15 -19 13 -22 Z', color: '#a5bfd4' },
  ],
  garden: [
    { path: 'M -14 11 Q -7 4 4 10 Q 14 5 20 11 L 20 17 H -13 Z', color: '#b0c98d' },
    { path: 'M -3 15 L -5 -4 -3 -6 0 14 Z M 11 13 L 12 -10 14 -10 13 14 Z M -4 5 Q -11 4 -10 1 Q -4 1 -4 5 Z M 12 3 Q 18 -2 19 2 Q 18 5 12 5 Z', color: '#77a787' },
    { path: 'M -7 -7 Q -15 -10 -11 -15 Q -8 -16 -5 -13 Q -1 -20 2 -16 Q 4 -14 0 -11 Q 4 -9 1 -6 Q -1 -3 -5 -7 Z', color: '#d48ba3' },
    { path: 'M 9 -11 Q 5 -14 10 -16 Q 13 -16 13 -13 Q 17 -18 20 -14 Q 22 -11 17 -10 Q 20 -7 16 -5 Q 13 -4 12 -8 Q 7 -6 8 -10 Z', color: '#8695c5' },
    { path: 'M -8 -11 Q -4 -14 -2 -11 Q -3 -8 -6 -8 Z M 11 -10 Q 14 -14 16 -10 Q 15 -7 12 -8 Z', color: '#edb66c' },
  ],
}

interface DeskPlan {
  readonly tabletop: string
  readonly cover: string
  readonly drawing: keyof typeof PAGE_ILLUSTRATION
  readonly book: { x: number; y: number; angle: number }
  readonly tray: { x: number; y: number; angle: number }
  readonly brush: { x: number; y: number; angle: number }
  readonly lamp: { x: number; y: number }
}

const MAPLE_DESK: DeskPlan = {
  tabletop: '#a8795c', cover: '#d68770', drawing: 'mountain',
  book: { x: -12, y: -3, angle: -.13 }, tray: { x: 29, y: 3, angle: .13 },
  brush: { x: 24, y: 26, angle: .99 }, lamp: { x: 31, y: -27 },
}
const DESK_PLANS: readonly DeskPlan[] = [
  MAPLE_DESK,
  {
    tabletop: '#7c727f', cover: '#91adc8', drawing: 'rocket',
    book: { x: 11, y: -2, angle: .18 }, tray: { x: -27, y: 5, angle: -.19 },
    brush: { x: -24, y: 27, angle: -1.05 }, lamp: { x: -31, y: -25 },
  },
  {
    tabletop: '#bc9871', cover: '#b179a1', drawing: 'rainbow',
    book: { x: -10, y: -1, angle: -.09 }, tray: { x: 29, y: 7, angle: .51 },
    brush: { x: 27, y: 23, angle: 1.15 }, lamp: { x: 28, y: -24 },
  },
  {
    tabletop: '#827c66', cover: '#89a68c', drawing: 'garden',
    book: { x: -3, y: 1, angle: .11 }, tray: { x: 31, y: 6, angle: -.19 },
    brush: { x: -30, y: -10, angle: -.43 }, lamp: { x: 32, y: -26 },
  },
]

function paintDeskSurface(ctx: CanvasRenderingContext2D, color: string, night: boolean): void {
  const surface = new Path2D(DESK_SURFACE)
  softArtShadow(ctx, DESK_CAST, night, CAST_OPACITY)
  ctx.save()
  ctx.translate(DESK_EDGE_OFFSET, DESK_EDGE_OFFSET)
  ctx.fillStyle = flatArtColor('#5e4747', night)
  ctx.fill(surface)
  ctx.restore()
  ctx.fillStyle = reliefFill(ctx, DESK_TOP, { albedo: color, finish: 'matte' }, night)
  ctx.fill(surface)
  ctx.strokeStyle = 'rgba(45,37,44,.23)'
  ctx.lineWidth = DETAIL_WIDTH
  ctx.stroke(new Path2D(DESK_GRAIN))
  ctx.strokeStyle = WARM_HIGHLIGHT
  ctx.stroke(new Path2D(DESK_BEVEL))
}

function paintBinder(ctx: CanvasRenderingContext2D, night: boolean): void {
  const ring = new Path2D(BINDER_RING)
  const gleam = new Path2D(BINDER_GLEAM)
  for (let y = BOOK_BINDING.firstHole; y <= BOOK_BINDING.lastHole; y += BOOK_BINDING.holeSpacing) {
    ctx.save()
    ctx.translate(0, y)
    fillArtEllipse(ctx, { x: -20, y: 0, rx: 1.2, ry: 1.45 }, flatArtColor('#81707e', night))
    ctx.lineWidth = BINDER_WIDTH
    ctx.strokeStyle = flatArtColor('#5f655f', night)
    ctx.stroke(ring)
    ctx.lineWidth = DETAIL_WIDTH
    ctx.strokeStyle = WARM_HIGHLIGHT
    ctx.stroke(gleam)
    ctx.restore()
  }
}

function paintSketchbook(ctx: CanvasRenderingContext2D, plan: DeskPlan, night: boolean): void {
  ctx.save()
  ctx.translate(plan.book.x, plan.book.y)
  ctx.rotate(plan.book.angle)
  softArtShadow(ctx, { x: 4, y: 5, rx: 31, ry: 35 }, night, CAST_OPACITY)
  ctx.fillStyle = flatArtColor(plan.cover, night)
  raisedCutout(ctx, DESK_LIFT.book, night, () => ctx.fill(new Path2D(BOOK_COVER)))
  ctx.fillStyle = flatArtColor('#b5a38e', night)
  ctx.fill(new Path2D(BOOK_PAGES))
  ctx.fillStyle = reliefFill(ctx, PAPER, { albedo: '#f5dfb9', finish: 'matte' }, night, PAPER_RELIEF_DEPTH)
  raisedCutout(ctx, DESK_LIFT.page, night, () => ctx.fill(new Path2D(BOOK_PAGE)))
  ctx.strokeStyle = night ? 'rgba(225,189,160,.29)' : 'rgba(206,124,118,.48)'
  ctx.lineWidth = DETAIL_WIDTH
  ctx.stroke(new Path2D(PAPER_RULE))
  for (const layer of PAGE_ILLUSTRATION[plan.drawing]) {
    ctx.fillStyle = flatArtColor(layer.color, night)
    ctx.fill(new Path2D(layer.path))
  }
  const curl = new Path2D(PAPER_CURL)
  ctx.fillStyle = reliefFill(ctx, PAPER_CURL_RELIEF, { albedo: '#ffeabe', finish: 'matte' }, night)
  raisedCutout(ctx, DESK_LIFT.corner, night, () => ctx.fill(curl))
  ctx.strokeStyle = WARM_HIGHLIGHT
  ctx.stroke(curl)
  paintBinder(ctx, night)
  ctx.restore()
}

const WATERCOLOUR_TRAY = 'M -8 -16 H 8 Q 10 -16 10 -13 V 13 Q 10 16 8 16 H -8 Q -10 16 -10 13 V -13 Q -10 -16 -8 -16 Z'
const TRAY_SHADOW = { x: 2, y: 3, rx: 14, ry: 20 }
const TRAY_EDGE = { x: 0, y: 0, rx: 10, ry: 16 }
const PAINT_WELLS = [
  { x: -4.8, y: -10.1, color: '#e38b88' }, { x: 4.8, y: -10.1, color: '#f0ba65' },
  { x: -4.8, y: -2, color: '#81b27a' }, { x: 4.8, y: -2, color: '#6aa8bf' },
  { x: -4.8, y: 6.1, color: '#8a86bf' }, { x: 4.8, y: 6.1, color: '#c3769d' },
]
const TRAY_MIX = { x: 0, y: 12.5, rx: 6.5, ry: 1.7 }
const WELL_GLINT = { xOffset: -.5, yOffset: -.8, rx: 1.3, ry: .52 }

function paintTray(ctx: CanvasRenderingContext2D, placement: DeskPlan['tray'], night: boolean): void {
  ctx.save()
  ctx.translate(placement.x, placement.y)
  ctx.rotate(placement.angle)
  softArtShadow(ctx, TRAY_SHADOW, night, CAST_OPACITY)
  ctx.fillStyle = reliefFill(ctx, TRAY_EDGE, { albedo: '#d7ceb5', finish: 'stone' }, night)
  raisedCutout(ctx, DESK_LIFT.tray, night, () => ctx.fill(new Path2D(WATERCOLOUR_TRAY)))
  for (const { x, y, color } of PAINT_WELLS) {
    fillArtEllipse(ctx, { x, y, rx: 3.7, ry: 3.6 }, flatArtColor('#7e685f', night))
    const well = { x, y, rx: 2.8, ry: 2.8 }
    fillArtEllipse(ctx, well, reliefFill(ctx, well, { albedo: color, finish: 'skin' }, night, -1))
    fillArtEllipse(ctx, { x: x + WELL_GLINT.xOffset, y: y + WELL_GLINT.yOffset, rx: WELL_GLINT.rx, ry: WELL_GLINT.ry }, 'rgba(255,241,223,.45)')
  }
  fillArtEllipse(ctx, TRAY_MIX, flatArtColor('#a792a0', night))
  ctx.restore()
}

const BRUSH = { x: 0, y: 0, rx: 2, ry: 18 }
const BRUSH_HANDLE = 'M -1.8 -2 Q -2.7 4 -1 16 Q 0 18 1 15 Q 2.1 3 1.8 -2 Z'
const BRUSH_FERRULE = 'M -2.4 -9 H 2.4 L 1.8 -2 H -1.8 Z'
const BRUSH_BRISTLES = 'M -2.4 -9 Q -3.5 -12 -1.1 -14 Q 0 -15 1.8 -17 Q 3 -14 2.4 -9 Z'
const BRUSH_LINES = 'M -1.1 1 Q -1.5 6 -.6 14 M -2.1 -3.5 H 2 M -2.3 -5 H 2.2 M -.5 -9 Q -.7 -12 1 -14'

function paintBrush(ctx: CanvasRenderingContext2D, placement: DeskPlan['brush'], night: boolean): void {
  ctx.save()
  ctx.translate(placement.x, placement.y)
  ctx.rotate(placement.angle)
  softArtShadow(ctx, { ...BRUSH, x: 2, y: 2, rx: 5 }, night, CAST_OPACITY)
  ctx.fillStyle = reliefFill(ctx, BRUSH, { albedo: '#ba694f', finish: 'skin' }, night)
  ctx.fill(new Path2D(BRUSH_HANDLE))
  ctx.fillStyle = reliefFill(ctx, BRUSH, { albedo: '#d9cbc0', finish: 'stone' }, night)
  ctx.fill(new Path2D(BRUSH_FERRULE))
  ctx.fillStyle = flatArtColor('#4f696f', night)
  ctx.fill(new Path2D(BRUSH_BRISTLES))
  ctx.strokeStyle = WARM_HIGHLIGHT
  ctx.lineWidth = DETAIL_WIDTH
  ctx.stroke(new Path2D(BRUSH_LINES))
  ctx.restore()
}

const TASK_BASE = { rx: 6.8, ry: 6.1 }
const TASK_SHADE = 'M -7 -5 Q -7 -8 -3 -8 H 3 Q 7 -8 7 -5 L 7 0 Q 0 4 -7 0 Z'
const TASK_EDGE = 'M -6 -.4 Q 0 2.4 6 -.4'
const TASK_POOL = { rx: 31, ry: 30, xOffset: .36, yOffset: 12 }
const TASK_POOL_HALO_STOP = .48

function paintDeskLamp(ctx: CanvasRenderingContext2D, lamp: DeskPlan['lamp'], night: boolean): void {
  if (night) {
    const x = lamp.x * TASK_POOL.xOffset
    const y = lamp.y + TASK_POOL.yOffset
    const pool = ctx.createRadialGradient(lamp.x, lamp.y, 0, x, y, TASK_POOL.rx)
    pool.addColorStop(0, 'rgba(255,196,121,.63)')
    pool.addColorStop(TASK_POOL_HALO_STOP, 'rgba(255,177,103,.24)')
    pool.addColorStop(1, 'rgba(255,177,103,0)')
    fillArtEllipse(ctx, { x, y, ...TASK_POOL }, pool)
  }
  ctx.save()
  ctx.translate(lamp.x, lamp.y)
  fillArtEllipse(ctx, { x: 1, y: 1, ...TASK_BASE }, flatArtColor('#636870', night))
  ctx.fillStyle = reliefFill(ctx, { x: 0, y: 0, rx: 7, ry: 6 }, { albedo: '#e7b373', finish: 'stone' }, night)
  raisedCutout(ctx, DESK_LIFT.lamp, night, () => ctx.fill(new Path2D(TASK_SHADE)))
  ctx.strokeStyle = night ? '#ffedb5' : '#fff1b1'
  ctx.lineWidth = 1.6
  ctx.stroke(new Path2D(TASK_EDGE))
  ctx.restore()
}

export function drawDesk(ctx: CanvasRenderingContext2D, variant: number, night: boolean, moving = false): void {
  const plan = DESK_PLANS[variant] ?? MAPLE_DESK
  ctx.save()
  paintDeskSurface(ctx, plan.tabletop, night)
  if (!moving) paintSketchbook(ctx, plan, night)
  paintTray(ctx, plan.tray, night)
  paintBrush(ctx, plan.brush, night)
  paintDeskLamp(ctx, plan.lamp, night)
  ctx.restore()
}

export function deskBook(variant: number) {
  return (DESK_PLANS[variant] ?? MAPLE_DESK).book
}

export function bedEyes(variant: number) {
  return (BED_PLANS[variant] ?? NAVY_BED).peeker
}

export function drawPages(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  paintSketchbook(ctx, DESK_PLANS[variant] ?? MAPLE_DESK, night)
}

export function drawBedCover(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const plan = BED_PLANS[variant] ?? NAVY_BED
  paintBlanket(ctx, plan, night)
  paintBedPosts(ctx, plan.wood, night)
}
