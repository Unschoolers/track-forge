import { raisedCutout } from '../raisedCutout'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

const FORT_SHADOW = { x: 5, y: 8, rx: 58, ry: 55 }
const CAST_SHADOW = .66
const EDGE_WIDTH = .95
const STITCH_WIDTH = .8
const STITCH_LENGTH = 1.1
const STITCH_GAP = 1.8
const STITCH_DASH = [STITCH_LENGTH, STITCH_GAP]
const ROOF = { x: 0, y: -10, rx: 37, ry: 34 }
const ROOF_DEPTH = { left: .72, right: 1.04 }
const ROOF_FOLD_HIGHLIGHT_OFFSET = -1.7
const LIFT = { pillow: 2.4, roof: 8, flap: 3.5, pennant: 4.5 }
const PILLOW = { x: 0, y: 0, rx: 15, ry: 10 }
const PILLOW_SHADOW = { ...PILLOW, x: 3, y: 3, rx: 17, ry: 13 }
const PILLOW_FORM = 'M -14 -9 Q -9 -8 0 -9 Q 10 -10 14 -9 Q 12 -4 14 8 Q 11 10 5 9 Q -5 7 -14 9 Q -12 4 -14 -9 Z'
const PILLOW_SEAM = 'M -12 -7 Q 0 -6 12 -7 Q 10 0 12 7 Q 0 6 -12 7 Q -10 0 -12 -7 Z'
const PILLOW_FOLDS = 'M -9 -6 Q -7 -3 -6 -1 M 9 -6 L 6 -3 M 11 6 Q 7 4 6 2 M -10 6 L -8 4'
const ROOF_STRIPES = 'M -40 -36 Q -19 -31 0 -34 Q 19 -30 40 -34 M -40 -22 Q -18 -18 1 -20 Q 21 -14 40 -20 M -40 -8 Q -21 -3 1 -7 Q 23 0 40 -8 M -40 7 Q -18 12 0 5 Q 21 14 40 6 M -40 21 Q -15 25 0 19 Q 20 29 40 18'
const ROOF_FOLDS = 'M -27 -35 Q -14 -27 -7 -24 M -29 -20 Q -19 -16 -11 -15 M -30 -9 Q -22 -9 -12 -4 M -29 12 Q -19 10 -12 10 M 6 -28 Q 17 -26 24 -29 M 7 -16 Q 17 -11 27 -11 M 6 -4 Q 18 3 28 0 M 11 14 Q 21 19 29 16'
const RIDGE = 'M 0 -44 Q -2 -24 0 -7 Q 1 9 1 18'
const RIDGE_STITCH = 'M -2 -42 Q -4 -16 -2 -4 Q -1 9 -1 16'
const FLAP_SHADOW = 'M -27 28 L 1 5 L 28 28 L 26 37 Q 1 36 -26 37 Z'
const LEFT_FLAP = 'M -32 23 Q -23 20 -14 16 L 1 10 Q -6 21 -15 29 L -24 36 Z'
const RIGHT_FLAP = 'M 1 10 L 31 23 L 26 36 Q 12 25 1 10 Z'
const RIGHT_FLAP_DEPTH = 1.65
const FLAP_SEAMS = 'M -31 24 L -24 34 Q -11 25 -2 14 M 5 13 Q 16 26 26 34 L 30 24'
const FRONT_LIGHTS = 'M -29 26 Q -22 28 -13 21 Q -5 21 1 12 Q 9 21 16 23 Q 25 28 29 26'
const BUNTING = 'M -20 24 Q 1 36 21 24'
const PENNANT_BUNTING = [
  { x: -13, y: 27, path: 'M -18 25 L -9 29 L -16 34 Z', color: '#f1ac70' },
  { x: 0, y: 31, path: 'M -5 30 Q 0 32 5 30 L 1 39 Z', color: '#85bfc1' },
  { x: 13, y: 27, path: 'M 9 30 L 18 26 L 16 35 Z', color: '#ce91b5' },
]
const PENNANT_RELIEF = { rx: 5, ry: 6 }
const BULB_POINTS = [
  { x: -28, y: 26 }, { x: -20, y: 25 }, { x: -12, y: 21 }, { x: -5, y: 18 },
  { x: 1, y: 12 }, { x: 8, y: 18 }, { x: 16, y: 23 }, { x: 23, y: 26 }, { x: 29, y: 26 },
]
const PINS = [{ x: -24, y: 33 }, { x: 25, y: 33 }]
const RIDGE_ENDS = [{ x: 0, y: -43 }, { x: 1, y: 10 }]
const CORNER_STAKES = 'M -30 -28 L -39 -32 M 27 -34 L 36 -39 M -27 30 L -37 41 M 27 30 L 35 42'
const STAKES = [{ x: -39, y: -32 }, { x: 36, y: -39 }, { x: -37, y: 41 }, { x: 35, y: 42 }]

interface PillowPlacement {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly scale: number
  readonly color: string
}

interface FortPlan {
  readonly left: string
  readonly right: string
  readonly palette: { cloth: string; stripes: string; dark: string; flap: string }
  readonly pillows: readonly PillowPlacement[]
}

const STANDARD: FortPlan = {
  left: 'M 0 -42 Q -16 -38 -29 -35 Q -28 -8 -35 20 Q -21 29 1 11 Q -3 -24 0 -42 Z',
  right: 'M 0 -42 Q 11 -36 29 -38 Q 25 -8 34 22 Q 18 26 1 11 Q -3 -17 0 -42 Z',
  palette: { cloth: '#da745e', stripes: '#ffd19c', dark: '#a94348', flap: '#ed935d' },
  pillows: [{ x: -28, y: 33, angle: -.34, scale: .97, color: '#75bdb1' }, { x: 29, y: 34, angle: .37, scale: .92, color: '#cea9dc' }],
}
const FORT_PLANS: readonly FortPlan[] = [
  STANDARD,
  {
    left: 'M 0 -43 L -26 -38 Q -22 -19 -32 -2 L -31 24 Q -11 24 1 11 Z',
    right: 'M 0 -43 L 33 -32 Q 37 -19 31 -12 L 31 23 Q 17 26 1 11 Z',
    palette: { cloth: '#6b9db4', stripes: '#c8ddc4', dark: '#376d9d', flap: '#91bfce' },
    pillows: [{ x: -34, y: 10, angle: -1.48, scale: .96, color: '#e3aa77' }, { x: 23, y: 37, angle: -.18, scale: .82, color: '#d8778c' }],
  },
  {
    left: 'M 0 -42 Q -9 -33 -30 -29 L -36 17 Q -10 32 1 11 Z',
    right: 'M 0 -42 Q 18 -36 28 -39 Q 31 -11 36 24 Q 22 32 1 11 Z',
    palette: { cloth: '#ae83be', stripes: '#f3d2ad', dark: '#79578e', flap: '#ca89a8' },
    pillows: [{ x: 35, y: 14, angle: 1.17, scale: .84, color: '#83bcaf' }, { x: -26, y: 34, angle: .42, scale: .89, color: '#ecaa77' }, { x: -3, y: 39, angle: -.12, scale: .8, color: '#929cdb' }],
  },
  {
    left: 'M 0 -43 L -34 -30 Q -30 -5 -36 18 L -20 28 1 11 Z',
    right: 'M 0 -43 L 26 -31 Q 22 -5 32 18 L 24 28 1 11 Z',
    palette: { cloth: '#84ae86', stripes: '#edd499', dark: '#567b63', flap: '#acc581' },
    pillows: [{ x: -29, y: 35, angle: -.3, scale: .84, color: '#e4a4a2' }, { x: 28, y: 34, angle: -.42, scale: .87, color: '#e5b671' }, { x: 29, y: -27, angle: 1.1, scale: .87, color: '#92add5' }],
  },
]

export function paintPillow(ctx: CanvasRenderingContext2D, pillow: PillowPlacement, night: boolean): void {
  ctx.save()
  ctx.translate(pillow.x, pillow.y)
  ctx.rotate(pillow.angle)
  ctx.scale(pillow.scale, pillow.scale)
  softArtShadow(ctx, PILLOW_SHADOW, night, CAST_SHADOW)
  ctx.fillStyle = reliefFill(ctx, PILLOW, { albedo: pillow.color, finish: 'cloth' }, night)
  raisedCutout(ctx, LIFT.pillow, night, () => ctx.fill(new Path2D(PILLOW_FORM)))
  ctx.lineWidth = STITCH_WIDTH
  ctx.strokeStyle = night ? 'rgba(185,200,230,.39)' : 'rgba(255,243,191,.81)'
  ctx.stroke(new Path2D(PILLOW_SEAM))
  ctx.strokeStyle = 'rgba(40,29,50,.27)'
  ctx.stroke(new Path2D(PILLOW_FOLDS))
  ctx.restore()
}

function paintRoofPanel(ctx: CanvasRenderingContext2D, material: FortPlan['palette'], side: string, night: boolean, depth: number): void {
  const path = new Path2D(side)
  ctx.fillStyle = reliefFill(ctx, ROOF, { albedo: material.cloth, finish: 'cloth' }, night, depth)
  raisedCutout(ctx, LIFT.roof, night, () => ctx.fill(path))
  ctx.save()
  ctx.clip(path)
  const stripes = new Path2D(ROOF_STRIPES)
  ctx.strokeStyle = reliefFill(ctx, ROOF, { albedo: material.stripes, finish: 'cloth' }, night, depth)
  ctx.lineWidth = 3.7
  ctx.stroke(stripes)
  ctx.strokeStyle = 'rgba(57,35,56,.22)'
  ctx.lineWidth = 1.6
  ctx.stroke(new Path2D(ROOF_FOLDS))
  ctx.translate(0, ROOF_FOLD_HIGHLIGHT_OFFSET)
  ctx.strokeStyle = 'rgba(255,244,213,.37)'
  ctx.lineWidth = STITCH_WIDTH
  ctx.stroke(new Path2D(ROOF_FOLDS))
  ctx.restore()
  ctx.strokeStyle = flatArtColor(material.dark, night)
  ctx.lineWidth = EDGE_WIDTH
  ctx.stroke(path)
  ctx.strokeStyle = 'rgba(255,234,198,.66)'
  ctx.setLineDash(STITCH_DASH)
  ctx.lineWidth = STITCH_WIDTH
  ctx.stroke(path)
  ctx.setLineDash([])
}

function paintRidge(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.lineWidth = 3.3
  ctx.strokeStyle = 'rgba(35,28,40,.48)'
  ctx.stroke(new Path2D(RIDGE))
  ctx.lineWidth = EDGE_WIDTH
  ctx.strokeStyle = 'rgba(255,237,194,.53)'
  ctx.stroke(new Path2D(RIDGE_STITCH))
  for (const end of RIDGE_ENDS) {
    fillArtEllipse(ctx, { ...end, rx: 1.9, ry: 2.5 }, flatArtColor('#c49162', night))
  }
}

function paintFlaps(ctx: CanvasRenderingContext2D, color: string, night: boolean): void {
  ctx.fillStyle = night ? '#151930' : '#39263a'
  ctx.fill(new Path2D(FLAP_SHADOW))
  ctx.fillStyle = reliefFill(ctx, { x: -18, y: 22, rx: 13, ry: 16 }, { albedo: color, finish: 'cloth' }, night)
  raisedCutout(ctx, LIFT.flap, night, () => ctx.fill(new Path2D(LEFT_FLAP)))
  ctx.fillStyle = reliefFill(ctx, { x: 10, y: 18, rx: 19, ry: 16 }, { albedo: color, finish: 'cloth' }, night, RIGHT_FLAP_DEPTH)
  raisedCutout(ctx, LIFT.flap, night, () => ctx.fill(new Path2D(RIGHT_FLAP)))
  ctx.lineWidth = STITCH_WIDTH
  ctx.strokeStyle = 'rgba(255,236,204,.7)'
  ctx.setLineDash(STITCH_DASH)
  ctx.stroke(new Path2D(FLAP_SEAMS))
  ctx.setLineDash([])
  for (const pin of PINS) fillArtEllipse(ctx, { ...pin, rx: 1.8, ry: 1.9 }, flatArtColor('#f8c76a', night))
}

function paintBunting(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.lineWidth = EDGE_WIDTH
  ctx.strokeStyle = flatArtColor('#e6c8a0', night)
  ctx.stroke(new Path2D(BUNTING))
  for (const { x, y, path, color } of PENNANT_BUNTING) {
    ctx.fillStyle = reliefFill(ctx, { x, y, ...PENNANT_RELIEF }, { albedo: color, finish: 'cloth' }, night)
    raisedCutout(ctx, LIFT.pennant, night, () => ctx.fill(new Path2D(path)))
  }
}

function paintFairyLights(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.lineWidth = EDGE_WIDTH
  ctx.strokeStyle = '#655543'
  ctx.stroke(new Path2D(FRONT_LIGHTS))
  for (const bulb of BULB_POINTS) {
    if (night) {
      const radius = 9
      const glow = ctx.createRadialGradient(bulb.x, bulb.y, 0, bulb.x, bulb.y, radius)
      glow.addColorStop(0, 'rgba(255,182,106,.62)')
      glow.addColorStop(1, 'rgba(255,182,106,0)')
      fillArtEllipse(ctx, { ...bulb, rx: radius, ry: radius }, glow)
    }
    fillArtEllipse(ctx, { ...bulb, rx: 1.5, ry: 1.6 }, night ? '#fff6cb' : '#ffdb92')
  }
}

export function drawFort(ctx: CanvasRenderingContext2D, variant: number, night: boolean, moving = false): void {
  const plan = FORT_PLANS[variant] ?? STANDARD
  ctx.save()
  softArtShadow(ctx, FORT_SHADOW, night, CAST_SHADOW)
  ctx.lineWidth = EDGE_WIDTH
  ctx.strokeStyle = flatArtColor('#c79d78', night)
  ctx.stroke(new Path2D(CORNER_STAKES))
  for (const stake of STAKES) fillArtEllipse(ctx, { ...stake, rx: 1.6, ry: 2.1 }, flatArtColor('#ad876c', night))
  drawCanopy(ctx, variant, night)
  paintFlaps(ctx, plan.palette.flap, night)
  for (const pillow of plan.pillows) paintPillow(ctx, pillow, night)
  if (!moving) drawFortLights(ctx, night)
  ctx.restore()
}

export function drawFortLights(ctx: CanvasRenderingContext2D, night: boolean): void {
  paintBunting(ctx, night)
  paintFairyLights(ctx, night)
}

export function drawCanopy(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const plan = FORT_PLANS[variant] ?? STANDARD
  paintRoofPanel(ctx, plan.palette, plan.left, night, ROOF_DEPTH.left)
  paintRoofPanel(ctx, { ...plan.palette, cloth: plan.palette.dark }, plan.right, night, ROOF_DEPTH.right)
  paintRidge(ctx, night)
}
