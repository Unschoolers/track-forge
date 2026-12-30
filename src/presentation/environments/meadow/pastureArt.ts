import { raisedCutout } from '../raisedCutout'
import { TAU } from '@/domain/config'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

type PastureFeature = 'cow' | 'hay-bale'
const HALF = .5
const DIAMETER = 2
interface Marking { readonly x: number; readonly y: number; readonly rx: number; readonly ry: number; readonly turn: number }
interface CowStyle {
  readonly coat: string
  readonly marking: string
  readonly muzzle: string
  readonly bell: string
  readonly patches: readonly Marking[]
}
interface BaleStyle { readonly straw: string; readonly shade: string; readonly twine: string; readonly round: boolean }

const COWS = [
  { coat: '#f0eee4', marking: '#171c1a', muzzle: '#c78b7a', bell: '#bb8736', patches: [
    { x: -7, y: -3, rx: 5.2, ry: 4.1, turn: -.3 }, { x: 3, y: 5, rx: 6.1, ry: 4.7, turn: .42 },
    { x: 7, y: -5, rx: 4.1, ry: 3.4, turn: -.58 }, { x: -6, y: 7, rx: 3.2, ry: 2.6, turn: .6 },
  ] },
  { coat: '#f4eadb', marking: '#9b583b', muzzle: '#bd8270', bell: '#c0923d', patches: [
    { x: -7, y: -4, rx: 5.8, ry: 4.4, turn: -.5 }, { x: 1, y: 5, rx: 5.2, ry: 4, turn: .3 },
    { x: 8, y: -4, rx: 3.8, ry: 3.1, turn: -.4 },
  ] },
  { coat: '#f0cf9a', marking: '#8e4426', muzzle: '#b77866', bell: '#b9822d', patches: [
    { x: -6, y: -3, rx: 4.6, ry: 3.7, turn: -.4 }, { x: 2, y: 5, rx: 6.1, ry: 4.4, turn: .5 },
    { x: 8, y: -4, rx: 4.2, ry: 3, turn: -.2 },
  ] },
  { coat: '#343936', marking: '#ece9df', muzzle: '#916e65', bell: '#a67b38', patches: [
    { x: -8, y: -4, rx: 4.4, ry: 3.2, turn: -.2 }, { x: 0, y: 5, rx: 5.1, ry: 3.8, turn: .38 },
    { x: 8, y: -3, rx: 3.5, ry: 2.8, turn: -.5 },
  ] },
] as const satisfies readonly CowStyle[]

const BALES = [
  { straw: '#d7a84d', shade: '#a97732', twine: '#80613a', round: true },
  { straw: '#c9943f', shade: '#96652d', twine: '#725638', round: false },
  { straw: '#dfb45f', shade: '#ae7c35', twine: '#87643b', round: true },
  { straw: '#cba05a', shade: '#956d38', twine: '#6e5538', round: false },
] as const satisfies readonly BaleStyle[]

const COW = {
  rise: 2.4, body: { x: -1, y: 4, rx: 16, ry: 11.5 },
  neck: { x: 12, y: 1, rx: 7.2, ry: 6.7 },
  head: { x: 18, y: -1, rx: 6.3, ry: 5.2 },
  muzzle: { x: 22, y: .2, rx: 3.2, ry: 2.8 },
  ears: [{ x: 14.2, y: -6.1, rx: 2.3, ry: 1.45 }, { x: 19.2, y: 4.7, rx: 2.4, ry: 1.4 }],
  legs: [{ x: -11, y: -3.7 }, { x: -10, y: 9 }, { x: 8, y: -3.2 }, { x: 8.5, y: 9.5 }],
  tail: { startX: -15, startY: 1, bendX: -21, bendY: -5, tipX: -23, tipY: -11 },
  tailEndCurve: { x: -1.2, y: 2.1, xEnd: -2.6, yEnd: 2.7 },
  hoofOffset: 3.8,
  shadow: { x: 2.4, y: 7, rx: 22.5, ry: 15, alpha: .74 },
  scale: 1.87,
  depth: .76,
}
const PATCH_LOBES = [
  [{ x: -.67, y: -.32, rx: .52, ry: .66 }, { x: .64, y: .27, rx: .43, ry: .54 }],
  [{ x: -.48, y: .44, rx: .48, ry: .57 }, { x: .65, y: -.35, rx: .5, ry: .4 }],
  [{ x: -.58, y: -.28, rx: .41, ry: .55 }, { x: .45, y: .42, rx: .58, ry: .43 }],
] as const
const BALE_GEOMETRY = {
  rise: 3.2, cylinder: { x: -5, y: 1, rx: 12.5, ry: 9.4 },
  cylinderEnd: { x: 7.3, y: 1, rx: 4.4, ry: 9.4 },
  rectangle: { x: -5, y: 2, rx: 12.5, ry: 8.1 },
  layerOffset: { x: 13, y: -8 },
  tieXs: { left: -10, middle: 0, right: 10 },
  squareTieXs: { left: -7, middle: 0, right: 7 },
  squareTieLine: { top: -6, bottom: 9 },
  scale: 1.7,
  shadow: { x: 3, y: 6, rx: 28, ry: 20, alpha: .73 },
  cylinderDepth: .55,
  rectangleDepth: .44,
  roundTie: { centerY: 1, radiusX: 1.1, radiusY: 8.4 },
  cornerRadius: 2.1,
}

function cowLegs(ctx: CanvasRenderingContext2D, style: CowStyle, night: boolean): void {
  for (const leg of COW.legs) {
    const limb = { ...leg, rx: 2.15, ry: 4.9 }
    fillArtEllipse(ctx, limb, reliefFill(ctx, limb, { albedo: style.coat, finish: 'leaf' }, night, COW.depth))
    fillArtEllipse(ctx, { x: leg.x, y: leg.y + COW.hoofOffset, rx: 2.12, ry: 1.2 }, flatArtColor('#40362d', night))
  }
}

function cowTail(ctx: CanvasRenderingContext2D, style: CowStyle, night: boolean): void {
  const { startX, startY, bendX, bendY, tipX, tipY } = COW.tail
  ctx.strokeStyle = flatArtColor(style.coat, night)
  ctx.lineWidth = 1.55
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(startX, startY)
  ctx.quadraticCurveTo(bendX, bendY, tipX, tipY)
  ctx.stroke()
  ctx.strokeStyle = flatArtColor(style.marking, night)
  ctx.lineWidth = 2.1
  ctx.beginPath()
  ctx.moveTo(tipX, tipY)
  const { x, y, xEnd, yEnd } = COW.tailEndCurve
  ctx.quadraticCurveTo(tipX + x, tipY + y, tipX + xEnd, tipY + yEnd)
  ctx.stroke()
}

function cowBody(ctx: CanvasRenderingContext2D, style: CowStyle, night: boolean): void {
  const coat = reliefFill(ctx, COW.body, { albedo: style.coat, finish: 'leaf' }, night, COW.depth)
  raisedCutout(ctx, COW.rise, night, () => fillArtEllipse(ctx, COW.body, coat))
  const marking = flatArtColor(style.marking, night)
  for (const [index, patch] of style.patches.entries()) {
    ctx.save()
    ctx.translate(patch.x, patch.y)
    ctx.rotate(patch.turn)
    ctx.fillStyle = marking
    ctx.beginPath()
    ctx.ellipse(0, 0, patch.rx, patch.ry, 0, 0, TAU)
    for (const lobe of PATCH_LOBES[index % PATCH_LOBES.length] ?? PATCH_LOBES[0]) {
      ctx.ellipse(patch.rx * lobe.x, patch.ry * lobe.y, patch.rx * lobe.rx, patch.ry * lobe.ry, 0, 0, TAU)
    }
    ctx.fill()
    ctx.restore()
  }
  ctx.strokeStyle = flatArtColor(night ? '#55655e' : '#645e4e', night)
  ctx.lineWidth = .48
  ctx.beginPath()
  ctx.ellipse(COW.body.x, COW.body.y, COW.body.rx, COW.body.ry, 0, 0, TAU)
  ctx.stroke()
}

function cowHead(ctx: CanvasRenderingContext2D, style: CowStyle, night: boolean): void {
  const { neck, head, muzzle, ears } = COW
  fillArtEllipse(ctx, neck, reliefFill(ctx, neck, { albedo: style.coat, finish: 'leaf' }, night, COW.depth))
  fillArtEllipse(ctx, head, reliefFill(ctx, head, { albedo: style.coat, finish: 'leaf' }, night, COW.depth))
  for (const patch of ears) fillArtEllipse(ctx, patch, flatArtColor(style.marking, night))
  fillArtEllipse(ctx, muzzle, flatArtColor(style.muzzle, night))
  fillArtEllipse(ctx, { x: 18.8, y: -4.1, rx: .62, ry: .7 }, flatArtColor('#292721', night))
  fillArtEllipse(ctx, { x: 18.8, y: 2.1, rx: .62, ry: .7 }, flatArtColor('#292721', night))
  fillArtEllipse(ctx, { x: 23.6, y: -.8, rx: .48, ry: .42 }, flatArtColor('#633f38', night))
  fillArtEllipse(ctx, { x: 23.6, y: 1.1, rx: .48, ry: .42 }, flatArtColor('#633f38', night))
  fillArtEllipse(ctx, { x: 12.4, y: 6.4, rx: 1.05, ry: 1.15 }, flatArtColor(style.bell, night))
  fillArtEllipse(ctx, { x: 12.4, y: 6.4, rx: .66, ry: .75 }, flatArtColor('#80602e', night))
}

function drawCow(ctx: CanvasRenderingContext2D, style: CowStyle, night: boolean): void {
  ctx.scale(COW.scale, COW.scale)
  softArtShadow(ctx, COW.shadow, night, COW.shadow.alpha)
  cowTail(ctx, style, night)
  cowLegs(ctx, style, night)
  cowBody(ctx, style, night)
  cowHead(ctx, style, night)
}

function drawRoundBale(ctx: CanvasRenderingContext2D, x: number, y: number, style: BaleStyle, night: boolean): void {
  const { cylinder, cylinderEnd, tieXs, cylinderDepth, roundTie } = BALE_GEOMETRY
  const body = { ...cylinder, x: cylinder.x + x, y: cylinder.y + y }
  const straw = reliefFill(ctx, body, { albedo: style.straw, finish: 'matte' }, night, cylinderDepth)
  raisedCutout(ctx, BALE_GEOMETRY.rise, night, () => fillArtEllipse(ctx, body, straw))
  fillArtEllipse(ctx, { ...cylinderEnd, x: cylinderEnd.x + x, y: cylinderEnd.y + y }, flatArtColor(style.shade, night))
  ctx.strokeStyle = flatArtColor(style.twine, night)
  ctx.lineWidth = .72
  for (const tieX of Object.values(tieXs)) {
    ctx.beginPath()
    ctx.ellipse(x + tieX, y + roundTie.centerY, roundTie.radiusX, roundTie.radiusY, 0, 0, TAU)
    ctx.stroke()
  }
}

function drawSquareBale(ctx: CanvasRenderingContext2D, x: number, y: number, style: BaleStyle, night: boolean): void {
  const { rectangle, squareTieXs, rectangleDepth, squareTieLine, cornerRadius } = BALE_GEOMETRY
  const block = { ...rectangle, x: rectangle.x + x, y: rectangle.y + y }
  ctx.fillStyle = reliefFill(ctx, block, { albedo: style.straw, finish: 'matte' }, night, rectangleDepth)
  ctx.beginPath()
  ctx.roundRect(block.x - block.rx, block.y - block.ry, block.rx * DIAMETER, block.ry * DIAMETER, cornerRadius)
  raisedCutout(ctx, BALE_GEOMETRY.rise, night, () => ctx.fill())
  ctx.strokeStyle = flatArtColor(style.twine, night)
  ctx.lineWidth = .68
  for (const tieX of Object.values(squareTieXs)) {
    ctx.beginPath()
    ctx.moveTo(x + tieX, y + squareTieLine.top)
    ctx.lineTo(x + tieX, y + squareTieLine.bottom)
    ctx.stroke()
  }
}

function drawBales(ctx: CanvasRenderingContext2D, style: BaleStyle, night: boolean): void {
  const { layerOffset, shadow, scale } = BALE_GEOMETRY
  ctx.scale(scale, scale)
  softArtShadow(ctx, shadow, night, shadow.alpha)
  if (style.round) {
    drawRoundBale(ctx, -layerOffset.x * HALF, layerOffset.y * HALF, style, night)
    drawRoundBale(ctx, layerOffset.x * HALF, -layerOffset.y * HALF, style, night)
    return
  }
  drawSquareBale(ctx, -layerOffset.x * HALF, layerOffset.y * HALF, style, night)
  drawSquareBale(ctx, layerOffset.x * HALF, -layerOffset.y * HALF, style, night)
}

export function drawPasture(ctx: CanvasRenderingContext2D, feature: PastureFeature, variant: number, night: boolean): void {
  const index = Math.abs(Math.trunc(variant)) % COWS.length
  ctx.save()
  if (feature === 'cow') drawCow(ctx, COWS[index] ?? COWS[0], night)
  else drawBales(ctx, BALES[index] ?? BALES[0], night)
  ctx.restore()
}

const GRAZE = [{ tilt: -.34, swish: .55 }, { tilt: -.18, swish: -.27 }, { tilt: .18, swish: -.83 }, { tilt: .05, swish: -.32 }] as const

export function drawHooves(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  ctx.scale(COW.scale, COW.scale)
  softArtShadow(ctx, COW.shadow, night, COW.shadow.alpha)
  cowLegs(ctx, COWS[variant] ?? COWS[0], night)
}

/** Pivot at the rump and the base of the neck. The hooves stay in the grass. */
export function drawGrazingCow(ctx: CanvasRenderingContext2D, variant: number, night: boolean, frame: number): void {
  const style = COWS[variant] ?? COWS[0]
  const { tilt, swish } = GRAZE[frame] ?? GRAZE[0]
  const { startX, startY } = COW.tail
  ctx.scale(COW.scale, COW.scale)
  ctx.save()
  ctx.translate(startX, startY)
  ctx.rotate(swish)
  ctx.translate(-startX, -startY)
  cowTail(ctx, style, night)
  ctx.restore()
  cowBody(ctx, style, night)
  ctx.translate(COW.neck.x, COW.neck.y)
  ctx.rotate(tilt)
  ctx.translate(-COW.neck.x, -COW.neck.y)
  cowHead(ctx, style, night)
}
