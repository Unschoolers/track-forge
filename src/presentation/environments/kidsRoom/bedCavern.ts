import { createArtCanvas } from '../meadowBitmapArt'
import { fillArtEllipse, flatArtColor, reliefFill } from '../zoneArtMaterials'
import { repeatPattern } from '../terrainBitmapPrimitives'
import { glowStar } from './nightSky'

const ROOM = { width: 768, height: 512, bay: 128, lip: 28, post: 52 }
const HALF = .5
const SKIRT = 'M 0 0 H 128 V 62 Q 120 89 96 80 Q 82 86 73 83 C 60 82 49 105 28 97 Q 6 94 0 62 Z'
const HEM = 'M 0 55 Q 10 90 26 89 C 46 93 57 73 71 75 Q 82 78 95 72 Q 115 82 128 55'
const FOLDS = [
  { position: 0, color: '#2b2547' }, { position: .12, color: '#605782' },
  { position: .26, color: '#887aa4' }, { position: .42, color: '#625483' },
  { position: .6, color: '#454075' }, { position: .74, color: '#373256' },
  { position: .89, color: '#656594' }, { position: 1, color: '#2b2547' },
]
const SHADOWS = [
  { at: 0, alpha: 0 }, { at: .08, alpha: .12 }, { at: .15, alpha: .36 },
  { at: .44, alpha: .36 }, { at: .53, alpha: .13 }, { at: .63, alpha: 0 },
]
const BEAM = { top: 93, foot: 405, thickness: 47, shade: 19, inset: 6, rim: 3 }
const PILES = [{ x: 124, y: 136 }, { x: 636, y: 136 }, { x: 380, y: 405 }]
export const HIDEOUTS = [{ x: 185, y: 158 }, { x: 591, y: 174 }, { x: 332, y: 455 }]
const EYES = { radius: 33, gap: 9, pupil: 3.8, eye: 7, glint: 1.6 }
const MOONS = [
  { x: 47, y: 196, r: 13 }, { x: 98, y: 220, r: 5 }, { x: 143, y: 255, r: 8 },
  { x: 278, y: 340, r: 10 }, { x: 439, y: 293, r: 20 }, { x: 505, y: 327, r: 5 },
  { x: 714, y: 236, r: 15 }, { x: 650, y: 307, r: 7 }, { x: 640, y: 440, r: 4 },
]
const THREAD = 4
const STITCH = [THREAD, THREAD]
const POST = { x: -48, y: -44, w: 96, h: 88, corner: 13 }
const WOOD = 'M-35 31 Q-42 -13 -32 -28 Q-24 -37 28 -31 M-22 27 Q-29 -18 -21 -22 C-8 -27 2 -23 9 -24 Q35 -25 29 21 M-16 -13 C-13 -21 24 -16 20 8 Q20 26 -10 17 Q-22 13 -16 -13'
const CORNER = { inset: 9, width: 78, height: 70, radius: 8 }

export function slatShadow(ctx: CanvasRenderingContext2D): CanvasPattern {
  const { context, canvas } = createArtCanvas(ROOM.bay, 1)
  const shade = context.createLinearGradient(0, 0, ROOM.bay, 0)
  for (const { at, alpha } of SHADOWS) shade.addColorStop(at, `rgba(9,5,30,${alpha})`)
  context.fillStyle = shade
  context.fillRect(0, 0, ROOM.bay, 1)
  return repeatPattern(ctx, canvas)
}

function drapery(ctx: CanvasRenderingContext2D, night: boolean): void {
  const fabric = ctx.createLinearGradient(0, 0, ROOM.bay, 0)
  for (const { position, color } of FOLDS) fabric.addColorStop(position, flatArtColor(color, night))
  const skirt = new Path2D(SKIRT)
  ctx.fillStyle = '#06071b8a'
  ctx.save()
  ctx.translate(0, ROOM.lip)
  ctx.fill(skirt)
  ctx.restore()
  ctx.fillStyle = fabric
  ctx.fill(skirt)
  ctx.lineWidth = BEAM.rim
  ctx.strokeStyle = '#f6b4a9a3'
  ctx.stroke(new Path2D(HEM))
  ctx.setLineDash(STITCH)
  ctx.translate(0, -BEAM.inset)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#ffeec2'
  ctx.stroke(new Path2D(HEM))
  ctx.translate(0, BEAM.inset)
  ctx.setLineDash([])
  ctx.translate(ROOM.post, ROOM.lip)
  glowStar(ctx, ROOM.lip * HALF, night ? '#caffdf' : '#ffeeae')
}

function beam(ctx: CanvasRenderingContext2D, y: number, night: boolean): void {
  const { width } = ROOM
  const { thickness, inset, shade, rim } = BEAM
  ctx.fillStyle = '#100c25bb'
  ctx.fillRect(0, y + shade, width, thickness)
  ctx.fillStyle = flatArtColor('#582f3d', night)
  ctx.fillRect(0, y, width, thickness)
  ctx.fillStyle = flatArtColor('#996452', night)
  ctx.fillRect(0, y + rim, width, thickness - inset - rim)
  ctx.fillStyle = '#ffc58e66'
  ctx.fillRect(0, y + inset, width, rim)
  ctx.strokeStyle = '#451a2e63'
  ctx.lineWidth = 1
  ctx.save()
  ctx.translate(0, y)
  ctx.stroke(new Path2D('M0 31 C85 24 195 36 250 33 S375 28 438 29 S649 34 768 31 M0 16 Q128 11 300 20 T542 17 T768 16'))
  ctx.restore()
}

function pillar(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { x, y, w, h, corner } = POST
  ctx.fillStyle = '#0e0b1eb8'
  ctx.fill(new Path2D('M-47 26 L-25 66 Q-19 76 -4 76 H55 Q73 76 71 63 V3 L43 -38 Z'))
  ctx.fillStyle = reliefFill(ctx, { x: 0, y: 0, rx: w, ry: h }, { albedo: '#9a5646', finish: 'cloth' }, night)
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, corner)
  ctx.fill()
  ctx.lineWidth = BEAM.rim
  ctx.strokeStyle = '#ffcd896e'
  ctx.stroke()
  ctx.beginPath()
  ctx.roundRect(x + CORNER.inset, y + CORNER.inset, CORNER.width, CORNER.height, CORNER.radius)
  ctx.fillStyle = flatArtColor('#ad7355', night)
  ctx.fill()
  ctx.strokeStyle = '#4214298d'
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.stroke(new Path2D(WOOD))
}

function peeking(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const { radius, gap, pupil, eye, glint } = EYES
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius)
  halo.addColorStop(0, '#bafc8592')
  halo.addColorStop(1, '#bafc8500')
  fillArtEllipse(ctx, { x, y, rx: radius, ry: radius }, halo)
  for (const center of [x - gap, x + gap]) {
    fillArtEllipse(ctx, { x: center, y, rx: eye, ry: eye }, '#f0ff97')
    fillArtEllipse(ctx, { x: center + glint, y, rx: pupil, ry: pupil }, '#251539')
    fillArtEllipse(ctx, { x: center, y: y - glint, rx: glint, ry: glint }, '#fff')
  }
}

export function drawBedCavern(ctx: CanvasRenderingContext2D, night: boolean, moving = false): void {
  const { width, height, bay } = ROOM
  const ambient = ctx.createLinearGradient(0, 0, 0, height)
  ambient.addColorStop(0, '#170f28')
  ambient.addColorStop(HALF, night ? '#252458' : '#413764')
  ambient.addColorStop(1, '#170f28')
  ctx.fillStyle = ambient
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = slatShadow(ctx)
  ctx.fillRect(0, 0, width, height)
  for (const { x, y, r } of MOONS) {
    ctx.save()
    ctx.translate(x, y)
    glowStar(ctx, r, night ? '#89f4e8' : '#d2c2e6')
    ctx.restore()
  }
  for (const y of [BEAM.top, BEAM.foot]) beam(ctx, y, night)
  for (const { x, y } of PILES) {
    ctx.save()
    ctx.translate(x, y)
    pillar(ctx, night)
    ctx.restore()
  }
  for (const x of Array.from({ length: width / bay }, (_, i) => i * bay)) {
    ctx.save()
    ctx.translate(x, 0)
    drapery(ctx, night)
    ctx.restore()
  }
  if (!moving) for (const { x, y } of HIDEOUTS) peeking(ctx, x, y)
}
