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
const DIAMETER_PER_RADIUS = 2
const FACE_RELIEF = .54
const TOY_SHADOW_OPACITY = .64

const BLOCK = {
  first: { x: -21, y: -16, rx: 24, ry: 24 }, second: { x: 21, y: 17, rx: 24, ry: 24 },
  firstTurn: -.16, secondTurn: .2, turnPerVariant: .08,
  tileRadius: 4, inlayRadius: 2, borderInset: 3, trimInset: 7, labelInset: 8, fontScale: 1.15,
  letters: ['R', 'A', 'W', 'M'], numbers: ['2', '6', '4', '9'],
} as const

const BOOK = {
  cover: { ...ORIGIN, rx: 49, ry: 40 }, coverRadius: 5, edgeRadius: 4, pageRadius: 5, printRadius: 4,
  leftEdge: { x: -23, y: 0, rx: 23, ry: 36 }, rightEdge: { x: 23, y: 0, rx: 23, ry: 36 },
  leftPage: { x: -23, y: -3, rx: 22, ry: 34 }, rightPage: { x: 23, y: -3, rx: 22, ry: 34 },
  binding: [{ x: 0, y: -35 }, { x: 0, y: 35 }], borderWidth: 2,
  illustration: { x: 25, y: -5, rx: 16, ry: 22 }, caption: [{ x: 13, y: 24 }, { x: 37, y: 21 }],
  bookmark: [{ x: 4, y: 32 }, { x: 11, y: 32 }, { x: 11, y: 47 }, { x: 7, y: 43 }, { x: 4, y: 47 }],
} as const

const PAGE_RULING = {
  lineCount: 7, firstY: -23, rowGap: 7, leftX: -38, middleX: -23, rightX: -7,
  rightDrop: 3, width: 1.45, alternatingPeriod: 2, oddLineInset: 5,
} as const

const CRAYON = {
  count: 4, spacing: 21, centerIndex: 1.5, staggerHeight: 9, fanCenter: 1.4, baseTurn: .13, turnPerVariant: .055,
  tip: [{ x: -7, y: -27 }, { x: -3, y: -39 }, { x: 2, y: -39 }, { x: 7, y: -27 }],
  body: { x: 0, y: 3, rx: 7, ry: 31 }, bodyRadius: 2, wrapper: { ...ORIGIN, rx: 7.6, ry: 20 },
  bands: { x: -7.5, rows: [{ y: -14 }, { y: 13 }], width: 15, height: 3.5 },
} as const

const TOP_BEADS = { baseCount: 5, orbitRadius: 33, centerOffset: 1, rx: 2.4, ry: 2.4 } as const
const MIRRORED_SIDES = [-1, 1] as const

const DINO_TAIL = {
  curlPeriod: 2, base: { x: -14, y: -13 },
  curves: [
    { first: { x: -32, y: -12 }, second: { x: -50, y: -10 }, end: { x: -47, y: 13 } },
    { first: { x: -42, y: -1 }, second: { x: -34, y: 3 }, end: { x: -13, y: 8 } },
  ],
  relief: { x: -27, y: 0, rx: 23, ry: 14 },
} as const

const DINO = {
  rearFoot: { x: -12, offsetY: 17, rx: 10, ry: 15 }, frontFoot: { x: 13, offsetY: 15, rx: 7, shortRy: 10, ry: 14 },
  claw: { inset: 4, gap: 4, rx: 1.3, ry: 2.3 },
  head: { x: 30, reach: 38, longVariant: 3, rx: 13, tallRy: 16, ry: 11 },
  spine: { count: 5, firstX: -20, gap: 8, rx: 3.8, tallVariant: 2, tallRy: 8, ry: 4.8 },
  eye: { offsetY: 7, whiteX: 1, pupilX: 2 },
} as const

function oval(ctx: CanvasRenderingContext2D, form: ArtEllipse, albedo: string, dark: boolean): void {
  fillArtEllipse(ctx, form, reliefFill(ctx, form, { albedo, finish: 'cloth' }, dark))
}

function disk(ctx: CanvasRenderingContext2D, form: ArtEllipse, albedo: string, dark: boolean): void {
  fillArtEllipse(ctx, form, flatArtColor(albedo, dark))
}

function roundedFace(ctx: CanvasRenderingContext2D, form: ArtEllipse, color: string | CanvasGradient, radius: number): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(form.x - form.rx, form.y - form.ry, form.rx * DIAMETER_PER_RADIUS, form.ry * DIAMETER_PER_RADIUS, radius)
  ctx.fill()
}

function raisedFace(ctx: CanvasRenderingContext2D, form: ArtEllipse, albedo: string, dark: boolean, radius: number): void {
  roundedFace(ctx, form, reliefFill(ctx, form, { albedo, finish: 'cloth' }, dark, FACE_RELIEF), radius)
}

function blockTile(ctx: CanvasRenderingContext2D, form: ArtEllipse, turn: number, symbol: string, paint: ToyPaint): void {
  const { x, y, rx, ry } = form
  const pigment = TOY_PIGMENTS[paint.variant] ?? TOY_PIGMENTS[0]
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  raisedFace(ctx, { ...ORIGIN, rx, ry }, paint.alternate ? '#98765f' : '#a7684a', paint.dark, BLOCK.tileRadius)
  raisedFace(ctx, { x: -1, y: -1.5, rx: rx - BLOCK.borderInset, ry: ry - BLOCK.borderInset }, pigment, paint.dark, BLOCK.tileRadius)
  raisedFace(ctx, { x: -1, y: -1.5, rx: rx - BLOCK.trimInset, ry: ry - BLOCK.trimInset }, '#d5a052', paint.dark, BLOCK.inlayRadius)
  raisedFace(ctx, { x: -1, y: -2, rx: rx - BLOCK.labelInset, ry: ry - BLOCK.labelInset }, '#ecd1a3', paint.dark, BLOCK.inlayRadius)
  ctx.font = `bold ${rx * BLOCK.fontScale}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = flatArtColor(pigment, paint.dark)
  ctx.fillText(symbol, -1, -1)
  ctx.restore()
}

function blocks(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const symbols = paint.alternate ? BLOCK.numbers : BLOCK.letters
  blockTile(ctx, BLOCK.first, BLOCK.firstTurn, symbols[paint.variant] ?? 'R', paint)
  blockTile(ctx, BLOCK.second, BLOCK.secondTurn + paint.variant * BLOCK.turnPerVariant, paint.alternate ? '★' : '◆', paint)
}

function ruledPage(ctx: CanvasRenderingContext2D, dark: boolean): void {
  const { firstY, rowGap, lineCount, leftX, middleX, rightX, rightDrop, width, alternatingPeriod, oddLineInset } = PAGE_RULING
  for (let i = 0; i < lineCount; i++) {
    const y = firstY + i * rowGap
    strokeArtPath(ctx, [{ x: leftX, y }, { x: middleX, y: y + 1 }, { x: rightX - i % alternatingPeriod * oddLineInset, y: y + rightDrop }], flatArtColor('#b79c8d', dark), width)
  }
}

function bookIllustration(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const color = TOY_PIGMENTS[paint.variant] ?? TOY_PIGMENTS[0]
  raisedFace(ctx, BOOK.illustration, paint.alternate ? '#bdcede' : '#e7c99d', paint.dark, BOOK.printRadius)
  if (paint.alternate) {
    disk(ctx, { x: 25, y: -9, rx: 10, ry: 10 }, '#e6af64', paint.dark)
    disk(ctx, { x: 29, y: -12, rx: 8, ry: 8 }, '#bdcede', paint.dark)
    disk(ctx, { x: 34, y: -20, rx: 2, ry: 2 }, CREAM, paint.dark)
  } else {
    fillArtPolygon(ctx, [{ x: 12, y: 7 }, { x: 27, y: -23 }, { x: 36, y: 9 }, { x: 26, y: 3 }], flatArtColor(color, paint.dark))
    disk(ctx, { x: 27, y: -6, rx: 3, ry: 3 }, CREAM, paint.dark)
  }
  strokeArtPath(ctx, BOOK.caption, flatArtColor('#ad8d85', paint.dark), BOOK.borderWidth)
}

function book(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const cover = TOY_PIGMENTS[paint.variant] ?? TOY_PIGMENTS[0]
  raisedFace(ctx, BOOK.cover, cover, paint.dark, BOOK.coverRadius)
  raisedFace(ctx, BOOK.leftEdge, '#e2cca3', paint.dark, BOOK.edgeRadius)
  raisedFace(ctx, BOOK.rightEdge, '#e0c6a2', paint.dark, BOOK.edgeRadius)
  raisedFace(ctx, BOOK.leftPage, '#f5e6c7', paint.dark, BOOK.pageRadius)
  raisedFace(ctx, BOOK.rightPage, '#f8e8cb', paint.dark, BOOK.pageRadius)
  strokeArtPath(ctx, BOOK.binding, flatArtColor('#a58d7c', paint.dark), BOOK.borderWidth)
  ruledPage(ctx, paint.dark)
  bookIllustration(ctx, paint)
  fillArtPolygon(ctx, BOOK.bookmark, flatArtColor(cover, paint.dark))
}

function crayon(ctx: CanvasRenderingContext2D, index: number, paint: ToyPaint): void {
  const { dark, variant } = paint
  const color = CRAYON_PIGMENTS[(index + variant) % CRAYON_PIGMENTS.length] ?? CRAYON_PIGMENTS[0]
  ctx.save()
  ctx.translate((index - CRAYON.centerIndex) * CRAYON.spacing, Math.sin(index + variant) * CRAYON.staggerHeight)
  ctx.rotate((index - CRAYON.fanCenter) * (CRAYON.baseTurn + variant * CRAYON.turnPerVariant))
  fillArtPolygon(ctx, CRAYON.tip, flatArtColor(color, dark))
  raisedFace(ctx, CRAYON.body, color, dark, CRAYON.bodyRadius)
  raisedFace(ctx, CRAYON.wrapper, '#dfc5a1', dark, 1)
  for (const { y } of CRAYON.bands.rows) {
    ctx.fillStyle = flatArtColor(color, dark)
    ctx.fillRect(CRAYON.bands.x, y, CRAYON.bands.width, CRAYON.bands.height)
  }
  disk(ctx, { ...ORIGIN, rx: 4, ry: 6 }, color, dark)
  ctx.restore()
}

function crayons(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  for (let i = 0; i < CRAYON.count; i++) crayon(ctx, i, paint)
}

function top(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const { dark, variant } = paint
  const color = TOY_PIGMENTS[variant] ?? TOY_PIGMENTS[0]
  oval(ctx, { ...ORIGIN, rx: 44, ry: 44 }, '#865c4b', dark)
  oval(ctx, { x: -1, y: -1, rx: 42, ry: 42 }, '#d8a25d', dark)
  oval(ctx, { x: -1, y: -1, rx: 38, ry: 38 }, color, dark)
  oval(ctx, { x: -1, y: -1, rx: 29, ry: 29 }, '#dfba83', dark)
  oval(ctx, { x: -1, y: -1, rx: 25, ry: 25 }, color, dark)
  const beadCount = TOP_BEADS.baseCount + variant
  for (let i = 0; i < beadCount; i++) {
    const angle = TAU * i / beadCount
    const x = Math.cos(angle) * TOP_BEADS.orbitRadius - TOP_BEADS.centerOffset
    const y = Math.sin(angle) * TOP_BEADS.orbitRadius - TOP_BEADS.centerOffset
    disk(ctx, { x, y, rx: TOP_BEADS.rx, ry: TOP_BEADS.ry }, CREAM, dark)
  }
  oval(ctx, { x: -1, y: -1, rx: 10, ry: 10 }, '#9b725a', dark)
  oval(ctx, { x: -2, y: -3, rx: 6, ry: 6 }, '#f0cc90', dark)
}

const DINO_PIGMENTS = ['#649875', '#ba8b61', '#62969c', '#9a79aa'] as const

function dinoTail(ctx: CanvasRenderingContext2D, paint: ToyPaint, color: string): void {
  const curl = paint.variant % DINO_TAIL.curlPeriod ? 1 : -1
  ctx.save()
  ctx.scale(1, curl)
  ctx.beginPath()
  ctx.moveTo(DINO_TAIL.base.x, DINO_TAIL.base.y)
  for (const { first, second, end } of DINO_TAIL.curves) {
    ctx.bezierCurveTo(first.x, first.y, second.x, second.y, end.x, end.y)
  }
  ctx.closePath()
  ctx.fillStyle = reliefFill(ctx, DINO_TAIL.relief, { albedo: color, finish: 'cloth' }, paint.dark)
  ctx.fill()
  ctx.restore()
}

function dinoFoot(ctx: CanvasRenderingContext2D, form: ArtEllipse, color: string, paint: ToyPaint): void {
  oval(ctx, form, color, paint.dark)
  const { inset, gap, rx, ry } = DINO.claw
  const tip = form.y + Math.sign(form.y) * (form.ry - inset)
  for (let i = -1; i <= 1; i++) disk(ctx, { x: form.x + i * gap, y: tip, rx, ry }, CREAM, paint.dark)
}

function dinosaur(ctx: CanvasRenderingContext2D, paint: ToyPaint): void {
  const { dark, variant, alternate } = paint
  const color = DINO_PIGMENTS[variant] ?? DINO_PIGMENTS[0]
  const spine = alternate ? '#df7455' : '#dbc178'
  const { head, rearFoot, frontFoot, spine: plates, eye } = DINO
  const headX = variant === head.longVariant ? head.reach : head.x
  dinoTail(ctx, paint, color)
  for (const sign of MIRRORED_SIDES) {
    dinoFoot(ctx, { x: rearFoot.x, y: rearFoot.offsetY * sign, rx: rearFoot.rx, ry: rearFoot.ry }, color, paint)
    dinoFoot(ctx, { x: frontFoot.x, y: frontFoot.offsetY * sign, rx: frontFoot.rx, ry: variant === 0 ? frontFoot.shortRy : frontFoot.ry }, color, paint)
  }
  oval(ctx, { x: -3, y: 0, rx: 27, ry: 18 }, color, dark)
  oval(ctx, { x: 22, y: 0, rx: 17, ry: 9 }, color, dark)
  oval(ctx, { x: headX, y: 0, rx: head.rx, ry: variant === 1 ? head.tallRy : head.ry }, color, dark)
  for (let i = 0; i < plates.count; i++) {
    const x = plates.firstX + i * plates.gap
    oval(ctx, { x, y: 0, rx: plates.rx, ry: variant === plates.tallVariant ? plates.tallRy : plates.ry }, spine, dark)
  }
  for (const sign of MIRRORED_SIDES) {
    disk(ctx, { x: headX + eye.whiteX, y: eye.offsetY * sign, rx: 3.1, ry: 2.3 }, CREAM, dark)
    disk(ctx, { x: headX + eye.pupilX, y: eye.offsetY * sign, rx: 1.55, ry: 1.65 }, INK, dark)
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
  softArtShadow(ctx, { ...shadow, rx, ry }, night, TOY_SHADOW_OPACITY)
  ctx.rotate(rotation)
  TOY_DRAWERS[feature](ctx, { dark: night, variant, alternate: usesAlternatePaint(item) })
}
