import { TAU } from '@/domain/config'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { fillArtPolygon, strokeArtPath } from '../zoneArtGeometry'
import { type ArtEllipse, fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

export type IllustratedToy = 'kids-blocks' | 'kids-book' | 'kids-crayons' | 'kids-dinosaur' | 'kids-top'
type Toy = { readonly feature: IllustratedToy; readonly kind: ZoneKind; readonly variant: number }
interface ToyPaint {
  readonly dark: boolean
  readonly alternate: boolean
  readonly variant: number
}

const CONTACT = {
  'kids-blocks': { height: 9, rx: 50, ry: 44 },
  'kids-book': { height: 5, rx: 53, ry: 49 },
  'kids-crayons': { height: 6, rx: 52, ry: 49 },
  'kids-dinosaur': { height: 13, rx: 53, ry: 43 },
  'kids-top': { height: 12, rx: 44, ry: 44 },
} as const satisfies Record<IllustratedToy, { readonly height: number; readonly rx: number; readonly ry: number }>

const TOY_PIGMENTS = ['#db5e58', '#59a1c7', '#dfa64f', '#9676bc'] as const
const CRAYON_PIGMENTS = ['#d65c68', '#e18a54', '#e8b552', '#84b175', '#5fa7b9', '#a985c8'] as const
const INK = '#625274'
const CREAM = '#f6e3bc'
const ORIGIN = { x: 0, y: 0 }

function oval(ctx: CanvasRenderingContext2D, form: ArtEllipse, albedo: string, dark: boolean): void {
  fillArtEllipse(ctx, form, reliefFill(ctx, form, { albedo, finish: 'cloth' }, dark))
}

function disk(ctx: CanvasRenderingContext2D, form: ArtEllipse, albedo: string, dark: boolean): void {
  fillArtEllipse(ctx, form, flatArtColor(albedo, dark))
}

function roundedFace(ctx: CanvasRenderingContext2D, form: ArtEllipse, color: string | CanvasGradient, radius: number): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(form.x - form.rx, form.y - form.ry, form.rx * 2, form.ry * 2, radius)
  ctx.fill()
}

function raisedFace(ctx: CanvasRenderingContext2D, form: ArtEllipse, albedo: string, dark: boolean, radius: number): void {
  roundedFace(ctx, form, reliefFill(ctx, form, { albedo, finish: 'cloth' }, dark, .54), radius)
}

function blockTile(ctx: CanvasRenderingContext2D, form: ArtEllipse, turn: number, symbol: string, paint: ToyPaint): void {
  const { x, y, rx, ry } = form
  const pigment = TOY_PIGMENTS[paint.variant] ?? TOY_PIGMENTS[0]
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  raisedFace(ctx, { ...ORIGIN, rx, ry }, paint.alternate ? '#98765f' : '#a7684a', paint.dark, 4)
  raisedFace(ctx, { x: -1, y: -1.5, rx: rx - 3, ry: ry - 3 }, pigment, paint.dark, 4)
  raisedFace(ctx, { x: -1, y: -1.5, rx: rx - 7, ry: ry - 7 }, '#d5a052', paint.dark, 2)
  raisedFace(ctx, { x: -1, y: -2, rx: rx - 8, ry: ry - 8 }, '#ecd1a3', paint.dark, 2)
  ctx.font = `bold ${rx * 1.15}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = flatArtColor(pigment, paint.dark)
  ctx.fillText(symbol, -1, -1)
  ctx.restore()
}

function blocks(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const letters = ['R', 'A', 'W', 'M']
  const numbers = ['2', '6', '4', '9']
  blockTile(ctx, { x: -21, y: -16, rx: 24, ry: 24 }, -.16, (paint.alternate ? numbers : letters)[paint.variant] ?? 'R', paint)
  blockTile(ctx, { x: 21, y: 17, rx: 24, ry: 24 }, .2 + paint.variant * .08, paint.alternate ? '★' : '◆', paint)
}

function ruledPage(ctx: CanvasRenderingContext2D, dark: boolean): void {
  for (let i = 0; i < 7; i++) {
    const y = -23 + i * 7
    strokeArtPath(ctx, [{ x: -38, y }, { x: -23, y: y + 1 }, { x: -7 - i % 2 * 5, y: y + 3 }], flatArtColor('#b79c8d', dark), 1.45)
  }
}

function bookIllustration(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const color = TOY_PIGMENTS[paint.variant] ?? TOY_PIGMENTS[0]
  raisedFace(ctx, { x: 25, y: -5, rx: 16, ry: 22 }, paint.alternate ? '#bdcede' : '#e7c99d', paint.dark, 4)
  if (paint.alternate) {
    disk(ctx, { x: 25, y: -9, rx: 10, ry: 10 }, '#e6af64', paint.dark)
    disk(ctx, { x: 29, y: -12, rx: 8, ry: 8 }, '#bdcede', paint.dark)
    disk(ctx, { x: 34, y: -20, rx: 2, ry: 2 }, CREAM, paint.dark)
  } else {
    fillArtPolygon(ctx, [{ x: 12, y: 7 }, { x: 27, y: -23 }, { x: 36, y: 9 }, { x: 26, y: 3 }], flatArtColor(color, paint.dark))
    disk(ctx, { x: 27, y: -6, rx: 3, ry: 3 }, CREAM, paint.dark)
  }
  strokeArtPath(ctx, [{ x: 13, y: 24 }, { x: 37, y: 21 }], flatArtColor('#ad8d85', paint.dark), 2)
}

function book(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const cover = TOY_PIGMENTS[paint.variant] ?? TOY_PIGMENTS[0]
  raisedFace(ctx, { ...ORIGIN, rx: 49, ry: 40 }, cover, paint.dark, 5)
  raisedFace(ctx, { x: -23, y: 0, rx: 23, ry: 36 }, '#e2cca3', paint.dark, 4)
  raisedFace(ctx, { x: 23, y: 0, rx: 23, ry: 36 }, '#e0c6a2', paint.dark, 4)
  raisedFace(ctx, { x: -23, y: -3, rx: 22, ry: 34 }, '#f5e6c7', paint.dark, 5)
  raisedFace(ctx, { x: 23, y: -3, rx: 22, ry: 34 }, '#f8e8cb', paint.dark, 5)
  strokeArtPath(ctx, [{ x: 0, y: -35 }, { x: 0, y: 35 }], flatArtColor('#a58d7c', paint.dark), 2)
  ruledPage(ctx, paint.dark)
  bookIllustration(ctx, paint)
  fillArtPolygon(ctx, [{ x: 4, y: 32 }, { x: 11, y: 32 }, { x: 11, y: 47 }, { x: 7, y: 43 }, { x: 4, y: 47 }], flatArtColor(cover, paint.dark))
}

function crayon(ctx: CanvasRenderingContext2D, index: number, paint: ToyPaint): void {
  const { dark, variant } = paint
  const color = CRAYON_PIGMENTS[(index + variant) % CRAYON_PIGMENTS.length] ?? CRAYON_PIGMENTS[0]
  ctx.save()
  ctx.translate((index - 1.5) * 21, Math.sin(index + variant) * 9)
  ctx.rotate((index - 1.4) * (.13 + variant * .055))
  fillArtPolygon(ctx, [{ x: -7, y: -27 }, { x: -3, y: -39 }, { x: 2, y: -39 }, { x: 7, y: -27 }], flatArtColor(color, dark))
  raisedFace(ctx, { x: 0, y: 3, rx: 7, ry: 31 }, color, dark, 2)
  raisedFace(ctx, { ...ORIGIN, rx: 7.6, ry: 20 }, '#dfc5a1', dark, 1)
  for (const y of [-14, 13]) {
    ctx.fillStyle = flatArtColor(color, dark)
    ctx.fillRect(-7.5, y, 15, 3.5)
  }
  disk(ctx, { ...ORIGIN, rx: 4, ry: 6 }, color, dark)
  ctx.restore()
}

function crayons(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  for (let i = 0; i < 4; i++) crayon(ctx, i, paint)
}

function top(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const { dark, variant } = paint
  const color = TOY_PIGMENTS[variant] ?? TOY_PIGMENTS[0]
  oval(ctx, { ...ORIGIN, rx: 44, ry: 44 }, '#865c4b', dark)
  oval(ctx, { x: -1, y: -1, rx: 42, ry: 42 }, '#d8a25d', dark)
  oval(ctx, { x: -1, y: -1, rx: 38, ry: 38 }, color, dark)
  oval(ctx, { x: -1, y: -1, rx: 29, ry: 29 }, '#dfba83', dark)
  oval(ctx, { x: -1, y: -1, rx: 25, ry: 25 }, color, dark)
  for (let i = 0; i < 5 + variant; i++) {
    const angle = TAU * i / (5 + variant)
    const x = Math.cos(angle) * 33 - 1
    const y = Math.sin(angle) * 33 - 1
    disk(ctx, { x, y, rx: 2.4, ry: 2.4 }, CREAM, dark)
  }
  oval(ctx, { x: -1, y: -1, rx: 10, ry: 10 }, '#9b725a', dark)
  oval(ctx, { x: -2, y: -3, rx: 6, ry: 6 }, '#f0cc90', dark)
}

const DINO_PIGMENTS = ['#649875', '#ba8b61', '#62969c', '#9a79aa'] as const

function dinoTail(ctx: CanvasRenderingContext2D, paint: ToyPaint, color: string): void {
  const curl = paint.variant % 2 ? 1 : -1
  ctx.save()
  ctx.scale(1, curl)
  ctx.beginPath()
  ctx.moveTo(-14, -13)
  ctx.bezierCurveTo(-32, -12, -50, -10, -47, 13)
  ctx.bezierCurveTo(-42, -1, -34, 3, -13, 8)
  ctx.closePath()
  ctx.fillStyle = reliefFill(ctx, { x: -27, y: 0, rx: 23, ry: 14 }, { albedo: color, finish: 'cloth' }, paint.dark)
  ctx.fill()
  ctx.restore()
}

function dinoFoot(ctx: CanvasRenderingContext2D, form: ArtEllipse, color: string, paint: ToyPaint): void {
  oval(ctx, form, color, paint.dark)
  const tip = form.y + Math.sign(form.y) * (form.ry - 4)
  for (let i = -1; i <= 1; i++) disk(ctx, { x: form.x + i * 4, y: tip, rx: 1.3, ry: 2.3 }, CREAM, paint.dark)
}

function dinosaur(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const { dark, variant, alternate } = paint
  const color = DINO_PIGMENTS[variant] ?? DINO_PIGMENTS[0]
  const spine = alternate ? '#df7455' : '#dbc178'
  const head = variant === 3 ? 38 : 30
  dinoTail(ctx, paint, color)
  for (const sign of [-1, 1]) {
    dinoFoot(ctx, { x: -12, y: 17 * sign, rx: 10, ry: 15 }, color, paint)
    dinoFoot(ctx, { x: 13, y: 15 * sign, rx: 7, ry: (variant === 0 ? 10 : 14) }, color, paint)
  }
  oval(ctx, { x: -3, y: 0, rx: 27, ry: 18 }, color, dark)
  oval(ctx, { x: 22, y: 0, rx: 17, ry: 9 }, color, dark)
  oval(ctx, { x: head, y: 0, rx: 13, ry: variant === 1 ? 16 : 11 }, color, dark)
  for (let i = 0; i < 5; i++) {
    const x = -20 + i * 8
    oval(ctx, { x, y: 0, rx: 3.8, ry: variant === 2 ? 8 : 4.8 }, spine, dark)
  }
  for (const sign of [-1, 1]) {
    disk(ctx, { x: head + 1, y: 7 * sign, rx: 3.1, ry: 2.3 }, CREAM, dark)
    disk(ctx, { x: head + 2, y: 7 * sign, rx: 1.55, ry: 1.65 }, INK, dark)
  }
  if (alternate) raisedFace(ctx, { x: 21, y: 0, rx: 3, ry: 10 }, '#e89455', dark, 1)
}

const TOY_DRAWERS = {
  'kids-blocks': blocks, 'kids-book': book, 'kids-crayons': crayons, 'kids-dinosaur': dinosaur, 'kids-top': top,
} as const

const THEMED_TOY_ZONES = new Set<ZoneKind>(['kids-toys', 'kids-bedtime', 'spectators'])

function usesAlternatePaint(item: Toy): boolean {
  return item.feature !== 'kids-top' && item.feature !== 'kids-crayons' && THEMED_TOY_ZONES.has(item.kind)
}


export function drawZoneToy(ctx: CanvasRenderingContext2D, item: Toy, night: boolean, rotation: number): void {
  const { feature, variant } = item
  const { height, rx, ry } = CONTACT[feature]
  const shadow = projectSunShadow(ORIGIN, height)
  softArtShadow(ctx, { ...shadow, rx, ry }, night, .64)
  ctx.rotate(rotation)
  TOY_DRAWERS[feature](ctx, { dark: night, variant, alternate: usesAlternatePaint(item) })
}
