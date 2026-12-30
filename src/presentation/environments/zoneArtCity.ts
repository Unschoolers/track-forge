import { TAU } from '@/domain/config'
import { mixDistrictCell } from './districtPaint'
import type { CITY_DETAIL_ATLASES } from './districtSheet'
import { raisedCutout } from './raisedCutout'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const SIZE = 94
const CONTACT = { x: 4, y: 6, rx: 50, ry: 50 }
const BENCH = { ...CONTACT, ry: 30 }
const ALPHA = .68
const STALL = { x: 0, y: 39, radius: 18, rim: .34 }
const PARK_PADS = [
  { width: 83, top: -8, depth: 33, corner: 6, rise: 3.3, contact: BENCH },
  { width: 89, top: -44, depth: 89, corner: 45, rise: 4.4, contact: CONTACT },
  { width: 81, top: -15, depth: 45, corner: 5, rise: 3.5, contact: BENCH },
  { width: 88, top: -27, depth: 67, corner: 8, rise: 3, contact: CONTACT },
] as const
const STONE = { rim: 2, seams: [{ x: -29 }, { x: -13 }, { x: 11 }, { x: 27 }], joint: 1.1, edging: 3 }
const EAVES = [
  { left: -37, right: 37, y: 35, depth: 12, sag: 3.8 },
  { left: -34, right: 29, y: 30, depth: 11, sag: 3.4 },
  { left: -39, right: 25, y: 34, depth: 11, sag: 3.8 },
  { left: -40, right: 32, y: 37, depth: 12, sag: 3.8 },
] as const
const FESTIVAL = { rise: 8.5, cable: .94, lineInset: 1.8, anchors: 1.6, bulbs: 10, bulb: 1.1, core: .62 }

function parkPad(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { width, top, depth, corner } = PARK_PADS[variant] ?? PARK_PADS[0]
  const { rim, seams, joint, edging } = STONE
  const left = -width * HALF
  ctx.fillStyle = night ? '#222c32' : '#637068'
  ctx.beginPath()
  ctx.roundRect(left, top, width, depth, corner)
  ctx.fill()
  ctx.fillStyle = night ? '#3f4748' : '#a5a38c'
  ctx.beginPath()
  ctx.roundRect(left + rim, top + rim, width - rim - rim, depth - rim - rim, corner - rim)
  ctx.fill()
  ctx.save()
  ctx.clip()
  ctx.fillStyle = night ? '#303a3b' : '#777d70'
  for (const { x } of seams) ctx.fillRect(x, top + depth - edging - rim, joint, edging)
  ctx.restore()
}

function stallApron(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { left, right, y, depth } = EAVES[variant] ?? EAVES[0]
  const { lineInset, cable, anchors } = FESTIVAL
  ctx.fillStyle = night ? '#343642' : '#7b7765'
  ctx.fillRect(left, y, right - left, depth)
  ctx.fillStyle = night ? '#5e594a' : '#b6a77e'
  ctx.fillRect(left, y + depth - lineInset, right - left, lineInset)
  for (const side of [left, right]) {
    const footing = Math.sign(side) * lineInset + side
    ctx.strokeStyle = night ? '#82796a' : '#d4c4a5'
    ctx.lineWidth = cable
    ctx.beginPath()
    ctx.moveTo(side, y)
    ctx.lineTo(footing, y + depth)
    ctx.stroke()
    ctx.fillStyle = night ? '#9c8e77' : '#e8d3ad'
    ctx.fillRect(footing - anchors * HALF, y + depth - anchors * HALF, anchors, anchors)
  }
}

function eaveLights(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { left, right, y, sag } = EAVES[variant] ?? EAVES[0]
  const { cable, bulbs, bulb, core } = FESTIVAL
  const span = right - left
  ctx.strokeStyle = night ? '#7a6470' : '#4c4342'
  ctx.lineWidth = cable
  ctx.beginPath()
  ctx.moveTo(left, y)
  ctx.quadraticCurveTo(left + span * HALF, y + sag + sag, right, y)
  ctx.stroke()
  for (let index = 0; index <= bulbs; index++) {
    const at = index / bulbs
    const x = left + span * at
    const offset = 1 - at - at
    const drop = sag * (1 - offset * offset)
    ctx.fillStyle = night ? '#ed9f51' : '#d2c9ae'
    ctx.beginPath()
    ctx.ellipse(x, y + drop, bulb, bulb, 0, 0, TAU)
    ctx.fill()
    if (night) {
      ctx.fillStyle = '#fff5c7'
      ctx.fillRect(x - core, y + drop - core, core + core, core + core)
    }
  }
}

function spill(ctx: CanvasRenderingContext2D): void {
  const { x, y, radius, rim } = STALL
  const lamp = ctx.createRadialGradient(x, y, 0, x, y, radius)
  lamp.addColorStop(0, '#ffefb5ec')
  lamp.addColorStop(rim, '#ffaf5680')
  lamp.addColorStop(1, '#ffac4500')
  ctx.fillStyle = lamp
  ctx.fillRect(x - radius, y - radius, radius + radius, radius + radius)
}

type Detail = keyof typeof CITY_DETAIL_ATLASES

export function drawCityPad(ctx: CanvasRenderingContext2D, feature: Detail, variant: number, night: boolean): void {
  const park = feature === 'city-bench'
  const pad = PARK_PADS[variant] ?? PARK_PADS[0]
  softArtShadow(ctx, park ? pad.contact : CONTACT, night, ALPHA)
  if (park) parkPad(ctx, variant, night)
  else {
    stallApron(ctx, variant, night)
    if (night) spill(ctx)
  }
}

export function drawCityTop(ctx: CanvasRenderingContext2D, feature: Detail, variant: number, night: boolean, finish: number): void {
  const park = feature === 'city-bench'
  const pad = PARK_PADS[variant] ?? PARK_PADS[0]
  const cell = mixDistrictCell(feature, variant, finish, night)
  raisedCutout(ctx, park ? pad.rise : FESTIVAL.rise, night, () => {
    ctx.drawImage(cell, -SIZE * HALF, -SIZE * HALF, SIZE, SIZE)
  })
  if (!park) eaveLights(ctx, variant, night)
}

export function drawCityDetail(ctx: CanvasRenderingContext2D, feature: Detail, variant: number, night: boolean, finish: number): void {
  drawCityPad(ctx, feature, variant, night)
  drawCityTop(ctx, feature, variant, night, finish)
}
