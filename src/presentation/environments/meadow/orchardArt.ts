import { raisedCutout } from '../raisedCutout'
import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { type ArtEllipse, fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'
import { meadowLight, plant } from './planting'

type Context = CanvasRenderingContext2D
type Crop = (ctx: Context, night: boolean) => void
type Crown = 'lime' | 'olive' | 'silver' | 'gold'

interface OrchardVariety {
  readonly foliage: Crown
  readonly crop: Crop
  readonly bunches: readonly (readonly Vector2[])[]
  readonly windfalls: readonly Vector2[]
  readonly ladder?: true
}

const QUARTER_TURN = .25
const CROWN = {
  turn: TAU * QUARTER_TURN, diameter: 102, bough: 59, left: -21, right: 20, rear: -15, near: 16,
  mainFruit: .73, sideFruit: .62, harvest: 2, height: 13, branchLift: 6,
}
const GROUND = {
  contact: { x: 8, y: 11, rx: 59, ry: 53 }, opacity: .67,
  grass: { x: -4, y: 5, rx: 57, ry: 52 }, grassCore: .63,
  fallScale: .43,
  fireflies: [{ x: -48, y: 27, radius: 4.3 }, { x: 38, y: 37, radius: 5.5 }], fireflyOpacity: .53,
}

const LADDER = {
  x: 32, y: 42, turn: -.45, top: -23, height: 37, halfWidth: 5, rail: 2, highlight: .65,
  rung: 1.8, pitch: 5, shadow: { x: 37, y: 49, rx: 12, ry: 15 }, shadowOpacity: .4,
}

const POMES = {
  apple: {
    area: { x: 0, y: 0, rx: 4.9, ry: 4.7 }, albedo: '#d74428', shine: '#ffc78a',
    outline: 'M0 -2.9 C-4.2 -6.4 -7.2 -1.1 -3.6 3.3 Q-1.9 5.5 0 4.6 C3.2 5.6 6.6 .4 4.6 -2.4 Q3.1 -4.8 0 -2.9 Z',
    stem: 'M0 -2.6 L2.3 -5.2', glint: { x: -1.15, y: -1.45, rx: .96, ry: .55 },
  },
  pear: {
    area: { x: 0, y: .7, rx: 4.3, ry: 5.7 }, albedo: '#dcbb45', shine: '#ffe5a1',
    outline: 'M-2.6 -4.7 C.46 -6.2 .91 -1.6 3.2 -.1 C6.3 2.7 4 6.1 .46 5.9 C-3.2 6 -5.3 2.7 -4.2 -.7 Q-3.4 -2.4 -2.6 -4.7 Z',
    stem: 'M-2.2 -4.5 L-3.3 -6.3', glint: { x: -2, y: .65, rx: 1.1, ry: .62 },
  },
}

const FRUIT = {
  bloomShadow: { x: 0, y: 0, rx: 4.9, ry: 4.7 },
  cherryStem: 'M-2.9 0 Q-.7 -2.8 0 -5.2 Q1.4 -3 2.8 1',
  cherry: [{ x: -2.9, y: 1, rx: 3.2, ry: 3.25 }, { x: 2.8, y: 1.7, rx: 3.15, ry: 3.3 }],
  petal: { x: 0, y: -2.2, rx: 1.8, ry: 2.2 },
  petalCount: 5,
  blossom: { x: 0, y: 0, rx: 1.25, ry: 1.2 },
  shadow: { x: 1.2, y: 1.8, alpha: .49 },
  glint: { x: -1.15, y: -1.45, rx: .96, ry: .55 },
  stemWidth: 1.12,
}

function orchardGround(ctx: Context, night: boolean): void {
  const { grass, grassCore, contact, opacity } = GROUND
  const color = ctx.createRadialGradient(grass.x, grass.y, 0, grass.x, grass.y, grass.rx)
  color.addColorStop(0, night ? '#243530a6' : '#765c369c')
  color.addColorStop(grassCore, night ? '#30433361' : '#74642e59')
  color.addColorStop(1, '#79663900')
  fillArtEllipse(ctx, grass, color)
  softArtShadow(ctx, contact, night, opacity)
}

function orchardLadder(ctx: Context, night: boolean): void {
  const { x, y, turn, top, height, halfWidth, rail, highlight, rung, pitch, shadow, shadowOpacity } = LADDER
  softArtShadow(ctx, shadow, night, shadowOpacity)
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.fillStyle = flatArtColor('#ad8056', night)
  for (let row = top + pitch; row < top + height; row += pitch) {
    ctx.fillRect(-halfWidth, row, halfWidth + halfWidth, rung)
  }
  const sun = flatArtColor('#e0b88a', night)
  const timber = flatArtColor('#865e41', night)
  for (const side of [-halfWidth, halfWidth]) {
    ctx.fillStyle = timber
    ctx.fillRect(side, top, rail, height)
    ctx.fillStyle = sun
    ctx.fillRect(side, top, highlight, height)
  }
  ctx.restore()
}

// Build a low, spreading crown with three overlapping boughs from the
// zone-only woodland atlas. Keep the ground shadow in world space.
function orchardCrown(ctx: Context, foliage: Crown, night: boolean): void {
  const { diameter, bough, left, right, rear, near } = CROWN
  raisedCutout(ctx, CROWN.height, night, () => {
    plant(ctx, 'olive', night, { x: right, y: near, size: bough })
    plant(ctx, foliage, night, { x: 0, y: 0, size: diameter })
  })
  raisedCutout(ctx, CROWN.branchLift, night, () => {
    plant(ctx, foliage, night, { x: left, y: rear, size: bough })
  })
}

function cropShadow(ctx: Context, area: ArtEllipse, night: boolean): void {
  const { x, y, alpha } = FRUIT.shadow
  softArtShadow(ctx, { ...area, x: area.x + x, y: area.y + y, rx: area.rx + 1, ry: area.ry + 1 }, night, alpha)
}

function pome(ctx: Context, { area, albedo, outline, stem, glint, shine }: typeof POMES.apple, night: boolean): void {
  cropShadow(ctx, area, night)
  ctx.fillStyle = reliefFill(ctx, area, { albedo, finish: 'leaf' }, night)
  ctx.fill(new Path2D(outline))
  ctx.strokeStyle = flatArtColor('#765235', night)
  ctx.lineWidth = FRUIT.stemWidth
  ctx.stroke(new Path2D(stem))
  fillArtEllipse(ctx, glint, flatArtColor(shine, night))
}

function cherry(ctx: Context, night: boolean): void {
  ctx.strokeStyle = flatArtColor('#aeb368', night)
  ctx.lineWidth = FRUIT.stemWidth
  ctx.stroke(new Path2D(FRUIT.cherryStem))
  const shine = flatArtColor('#e28d9d', night)
  for (const berry of FRUIT.cherry) {
    cropShadow(ctx, berry, night)
    fillArtEllipse(ctx, berry, reliefFill(ctx, berry, { albedo: '#9f2948', finish: 'leaf' }, night))
    fillArtEllipse(ctx, { ...FRUIT.glint, x: berry.x + FRUIT.glint.x, y: berry.y + FRUIT.glint.y }, shine)
  }
}

function blossom(ctx: Context, night: boolean): void {
  cropShadow(ctx, FRUIT.bloomShadow, night)
  const petals = reliefFill(ctx, FRUIT.bloomShadow, { albedo: '#f7c4ce', finish: 'leaf' }, night)
  for (let i = 0; i < FRUIT.petalCount; i++) {
    const turn = i * TAU / FRUIT.petalCount
    ctx.fillStyle = petals
    ctx.beginPath()
    ctx.ellipse(Math.sin(turn) * -FRUIT.petal.y, Math.cos(turn) * FRUIT.petal.y, FRUIT.petal.rx, FRUIT.petal.ry, turn, 0, TAU)
    ctx.fill()
  }
  fillArtEllipse(ctx, FRUIT.blossom, flatArtColor('#e79a7e', night))
}

const ORCHARD = [
  {
    foliage: 'lime',
    crop: (ctx, night) => pome(ctx, POMES.apple, night),
    bunches: [
      [{ x: -25, y: -16 }, { x: -18, y: -12 }, { x: -28, y: -8 }],
      [{ x: 6, y: -29 }, { x: 14, y: -25 }],
      [{ x: 29, y: -5 }, { x: 32, y: 3 }, { x: 22, y: 1 }],
      [{ x: -9, y: 15 }, { x: -17, y: 21 }],
      [{ x: 17, y: 24 }, { x: 25, y: 20 }],
    ],
    windfalls: [{ x: -28, y: 47 }, { x: -23, y: 50 }, { x: 17, y: 49 }],
  },
  {
    foliage: 'olive', ladder: true,
    crop: (ctx, night) => pome(ctx, POMES.pear, night),
    bunches: [
      [{ x: -22, y: 9 }, { x: -25, y: 18 }],
      [{ x: -17, y: -19 }, { x: -9, y: -17 }],
      [{ x: 14, y: -22 }, { x: 20, y: -15 }, { x: 11, y: -13 }],
      [{ x: 32, y: -3 }, { x: 33, y: 6 }],
      [{ x: -2, y: 21 }, { x: 6, y: 26 }],
    ],
    windfalls: [{ x: -25, y: 49 }, { x: 13, y: 50 }, { x: 18, y: 48 }],
  },
  {
    foliage: 'silver', crop: cherry,
    bunches: [
      [{ x: -32, y: -2 }, { x: -28, y: 6 }],
      [{ x: -10, y: -28 }, { x: -.5, y: -25 }],
      [{ x: 18, y: -20 }, { x: 27, y: -16 }],
      [{ x: 25, y: 12 }, { x: 32, y: 16 }],
      [{ x: -11, y: 28 }, { x: -3, y: 24 }],
    ],
    windfalls: [{ x: -36, y: 38 }, { x: 28, y: 45 }],
  },
  {
    foliage: 'gold', crop: blossom,
    bunches: [
      [{ x: -32, y: -4 }, { x: -27, y: -10 }, { x: -30, y: -18 }, { x: -23, y: -16 }],
      [{ x: -13, y: -28 }, { x: -6, y: -31 }, { x: -1, y: -25 }, { x: 2, y: -32 }],
      [{ x: 16, y: -19 }, { x: 21, y: -25 }, { x: 24, y: -17 }, { x: 30, y: -18 }],
      [{ x: 27, y: 9 }, { x: 34, y: 4 }, { x: 36, y: 12 }],
      [{ x: -21, y: 17 }, { x: -24, y: 24 }, { x: -17, y: 26 }, { x: -13, y: 20 }],
      [{ x: 5, y: 25 }, { x: 12, y: 27 }, { x: 13, y: 20 }, { x: 20, y: 23 }],
    ],
    windfalls: [{ x: -46, y: 32 }, { x: -41, y: 36 }, { x: 11, y: 48 }, { x: 17, y: 50 }],
  },
] as const satisfies readonly OrchardVariety[]

function orchardCrop(ctx: Context, crop: Crop, position: Vector2, scale: number, night: boolean): void {
  ctx.save()
  ctx.translate(position.x, position.y)
  ctx.scale(scale, scale)
  crop(ctx, night)
  ctx.restore()
}

function orchardFireflies(ctx: Context): void {
  ctx.save()
  ctx.globalAlpha *= GROUND.fireflyOpacity
  for (const { x, y, radius } of GROUND.fireflies) meadowLight(ctx, x, y, radius, false)
  ctx.restore()
}

/** Top-down Orchard artwork, baked once per variety and lighting condition. */
export function drawFruitTree(ctx: Context, variant: number, finish: number, night: boolean): void {
  drawOrchardBed(ctx, variant, finish, night)
  ctx.save()
  ctx.rotate(finish * CROWN.turn)
  drawOrchardTop(ctx, variant, night)
  ctx.restore()
  if (night && finish === 0) orchardFireflies(ctx)
}

export function drawOrchardBed(ctx: Context, variant: number, finish: number, night: boolean): void {
  const style: OrchardVariety = ORCHARD[variant] ?? ORCHARD[0]
  orchardGround(ctx, night)
  if (style.ladder && finish === CROWN.harvest) orchardLadder(ctx, night)
  ctx.save()
  ctx.rotate(finish * CROWN.turn)
  for (const windfall of style.windfalls) orchardCrop(ctx, style.crop, windfall, GROUND.fallScale, night)
  ctx.restore()
}

export function drawOrchardTop(ctx: Context, variant: number, night: boolean): void {
  const style = ORCHARD[variant] ?? ORCHARD[0]
  orchardCrown(ctx, style.foliage, night)
  for (const bunch of style.bunches) {
    for (const [index, fruit] of bunch.entries()) {
      orchardCrop(ctx, style.crop, fruit, index === 0 ? CROWN.mainFruit : CROWN.sideFruit, night)
    }
  }
}
