import { TAU } from '@/domain/config'
import type { DistrictFeature } from './districtSheet'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const SIDES = [-1, 1]
const LANTERN = {
  x: -38, y: 34, pole: 1.7, rise: 7, foot: 4.5, cap: 2.7, lens: 1.7,
  shade: { x: 2, y: 2, rx: 6, ry: 4 }, alpha: .90,
}
const CAFE = {
  shop: 0, courtyard: 4, terrace: 5, side: 22, front: 34,
  chairs: 4, chair: 4, spread: 10, radius: 9, panels: 8, cap: 1.1,
  shadow: { x: 4, y: 4, rx: 14, ry: 12 }, alpha: .84,
  cream: ['#ebba8c', '#fff4ce'], red: ['#982e24', '#d95333'], sage: ['#206267', '#459d95'],
  night: ['#d39760', '#77393b'], nightSage: ['#b49a72', '#21555a'],
} as const
const LIGHT = {
  brass: ['#fff4b8', '#ffac4cbc', '#ed782100'],
  azure: ['#e6fbff', '#64c9ffa6', '#218ade00'],
  sodium: ['#fff7cb', '#ff9e38a1', '#ff652400'],
  shoulder: .21, halo: 23, narrow: 18,
} as const

function glow(ctx: CanvasRenderingContext2D, radius: number, colors: readonly [string, string, string]): void {
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
  halo.addColorStop(0, colors[0])
  halo.addColorStop(LIGHT.shoulder, colors[1])
  halo.addColorStop(1, colors[2])
  ctx.fillStyle = halo
  ctx.fillRect(-radius, -radius, radius + radius, radius + radius)
}

function disc(ctx: CanvasRenderingContext2D, radius: number, color: string): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(0, 0, radius, radius, 0, 0, TAU)
  ctx.fill()
}

function parasol(ctx: CanvasRenderingContext2D, green: boolean, night: boolean): void {
  const { radius, panels, cap, cream } = CAFE
  const fabric = green ? CAFE.sage : CAFE.red
  const dim = green ? CAFE.nightSage : CAFE.night
  const step = TAU / panels
  for (let panel = 0; panel < panels; panel++) {
    const angle = step * panel
    const lit = Math.sin(angle) + Math.cos(angle) < 0 ? 1 : 0
    const stripe = panel % SIDES.length ? 1 : 0
    const paint = stripe ? fabric : cream
    ctx.fillStyle = night ? dim[stripe] : paint[lit]
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(radius * Math.cos(angle), radius * Math.sin(angle))
    ctx.lineTo(radius * Math.cos(angle + step), radius * Math.sin(angle + step))
    ctx.closePath()
    ctx.fill()
  }
  disc(ctx, cap, '#f5d59b')
}

function cafe(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { shop, courtyard, terrace, side, front, chairs, chair, spread, shadow, alpha } = CAFE
  if (variant !== shop && variant !== terrace && variant !== courtyard) return
  ctx.save()
  ctx.translate(variant === courtyard ? -side : side, front)
  softArtShadow(ctx, shadow, night, alpha)
  ctx.fillStyle = night ? '#683f30' : '#835333'
  for (let i = 0; i < chairs; i++) {
    ctx.fillRect(-chair * HALF, spread - chair * HALF, chair, chair)
    ctx.rotate(TAU / chairs)
  }
  parasol(ctx, variant === terrace, night)
  ctx.restore()
}

function lantern(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { x, y, pole, rise, foot, cap, lens, shade, alpha } = LANTERN
  ctx.translate(x, y)
  softArtShadow(ctx, shade, night, alpha)
  ctx.fillStyle = '#202927'
  ctx.fillRect(-pole * HALF, -rise, pole, rise)
  ctx.fillRect(-foot * HALF, -pole, foot, pole)
  ctx.translate(0, -rise)
  disc(ctx, cap, '#303a38')
  if (night) glow(ctx, LIGHT.halo, LIGHT.brass)
  disc(ctx, lens, night ? '#fff8d7' : '#dfb366')
}

const ENTRY = { span: 25, y: 28, depth: 4, inset: 1.3, wing: 32, length: 8, bollard: 2 }
function forecourt(ctx: CanvasRenderingContext2D, night: boolean, industrial: boolean): void {
  const { span, y, depth, inset, wing, length, bollard } = ENTRY
  const color = industrial ? LIGHT.sodium : LIGHT.azure
  ctx.translate(0, y)
  ctx.fillStyle = night ? '#091625' : '#344349'
  ctx.fillRect(-span * HALF, 0, span, depth)
  ctx.fillStyle = night ? color[0] : '#aabfc3'
  ctx.fillRect(-span * HALF, inset, span, inset)
  for (const side of SIDES) {
    ctx.save()
    ctx.translate(side * wing, inset)
    ctx.fillStyle = night ? '#11212c' : '#4c5352'
    ctx.fillRect(-bollard, -length, bollard + bollard, length)
    ctx.fillStyle = industrial ? '#deb24e' : '#abc3c8'
    ctx.fillRect(-bollard, -depth, bollard + bollard, inset)
    if (night) glow(ctx, LIGHT.narrow, color)
    ctx.restore()
  }
}

/** Street furniture is part of the facade stamp and shares its cache entry. */
export function dressFrontage(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean): void {
  ctx.save()
  if (feature === 'old-town-block') {
    cafe(ctx, variant, night)
    lantern(ctx, night)
  } else forecourt(ctx, night, feature === 'freight-block')
  ctx.restore()
}
