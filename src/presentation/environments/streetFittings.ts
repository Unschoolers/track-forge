import { houseSteps } from './houseDetails'
import { TAU } from '@/domain/config'
import { houseLightsOn, ORIGINAL_DISTRICT_COUNTS, type DistrictFeature } from './districtCatalog'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const SIDES = [-1, 1]
const LANTERN = {
  x: -38, y: 34, cap: 2.7, lens: 1.7, offsets: 3,
  shade: { x: 2, y: 2, rx: 6, ry: 4 }, alpha: .90,
}
const CAFE = {
  shop: 0, courtyard: 4, terrace: 5, laundry: 10, side: 22, front: 34,
  chairs: 4, chair: 4, spread: 10, radius: 9, panels: 8, cap: 1.1,
  shadow: { x: 4, y: 4, rx: 14, ry: 12 }, alpha: .84,
  cream: ['#ebba8c', '#fff4ce'], red: ['#982e24', '#d95333'], sage: ['#206267', '#459d95'],
  night: ['#d39760', '#77393b'], nightSage: ['#b49a72', '#21555a'],
} as const
const PARASOLS = [
  { fabric: CAFE.red, dim: CAFE.night },
  { fabric: CAFE.sage, dim: CAFE.nightSage },
  { fabric: ['#8c623b', '#bc9356'], dim: ['#bfa57c', '#74553b'] },
  { fabric: ['#4f5c79', '#6e809e'], dim: ['#ac9977', '#3b4c65'] },
] as const
const LIGHT = {
  brass: ['#fff4b8', '#ffac4cbc', '#ed782100'],
  azure: ['#e6fbff', '#64c9ffa6', '#218ade00'],
  sodium: ['#fff7cb', '#ff9e38a1', '#ff652400'],
  work: ['#fff5de', '#ffc568ab', '#ff913b00'],
  beacon: ['#fff2dd', '#ff4e39c8', '#ff2b1700'],
  shoulder: .21, halo: 23, narrow: 18, marker: 8, lamp: 12,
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

function parasol(ctx: CanvasRenderingContext2D, color: number, night: boolean): void {
  const { radius, panels, cap, cream } = CAFE
  const { fabric, dim } = PARASOLS[color] ?? PARASOLS[0]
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

function hasCafe(variant: number, finish: number): boolean {
  const { shop, courtyard, terrace, laundry } = CAFE
  if (variant === laundry) return finish !== 0 && finish % SIDES.length === 0
  return variant === shop || variant === terrace || variant === courtyard
}

function cafe(ctx: CanvasRenderingContext2D, variant: number, night: boolean, finish: number): void {
  const { courtyard, terrace, laundry, side, front, chairs, chair, spread, shadow, alpha } = CAFE
  if (!hasCafe(variant, finish)) return
  ctx.save()
  const left = variant === courtyard || variant === laundry
  ctx.translate(left ? -side : side, front)
  softArtShadow(ctx, shadow, night, alpha)
  ctx.fillStyle = night ? '#683f30' : '#835333'
  for (let i = 0; i < chairs; i++) {
    ctx.fillRect(-chair * HALF, spread - chair * HALF, chair, chair)
    ctx.rotate(TAU / chairs)
  }
  const baseColor = variant === terrace ? 1 : 0
  parasol(ctx, (baseColor + finish) % PARASOLS.length, night)
  ctx.restore()
}

function lantern(ctx: CanvasRenderingContext2D, variant: number, night: boolean, finish: number): void {
  const { x, y, cap, lens, shade, alpha, offsets } = LANTERN
  const original = finish === 0 && variant < ORIGINAL_DISTRICT_COUNTS['old-town-block']
  const right = variant === CAFE.courtyard || variant === CAFE.laundry
  ctx.translate(!original && right ? -x : x, y - finish % offsets)
  softArtShadow(ctx, shade, night, alpha)
  disc(ctx, cap, '#303a38')
  const lit = night && houseLightsOn(variant, finish)
  const warm = (variant + finish) % offsets
  if (lit) glow(ctx, warm ? LIGHT.halo : LIGHT.narrow, warm ? LIGHT.brass : LIGHT.work)
  disc(ctx, lens, lit ? '#fff8d7' : night ? '#454950' : '#dfb366')
}

const ENTRY = { span: 25, y: 28, depth: 4, inset: 1.3, wing: 32, length: 8, bollard: 2 }
const LOADING = { temperatureCycle: 4, spacing: 3, extraSpan: 3, extraWing: 4 }
const LOBBY = { hotel: 6, spacing: 3, extraSpan: 5, extraWing: 3 }

function loadingLights(variant: number, finish: number) {
  if (finish === 0 && variant < ORIGINAL_DISTRICT_COUNTS['freight-block']) return { color: LIGHT.sodium, posts: SIDES, span: ENTRY.span, wing: ENTRY.wing }
  const index = variant + finish
  const spacing = index % LOADING.spacing
  const color = index % LOADING.temperatureCycle === 1 ? LIGHT.azure : LIGHT.sodium
  const posts = spacing ? [index % SIDES.length ? -1 : 1] : SIDES
  return { color, posts, span: ENTRY.span + spacing * LOADING.extraSpan, wing: ENTRY.wing + spacing * LOADING.extraWing }
}

function lobbyLights(variant: number, finish: number) {
  const color = variant === LOBBY.hotel ? LIGHT.brass : LIGHT.azure
  const index = Math.max(0, variant + 1 - ORIGINAL_DISTRICT_COUNTS['downtown-block']) + finish
  const spacing = index % LOBBY.spacing
  return { color, posts: SIDES, span: ENTRY.span + spacing * LOBBY.extraSpan, wing: ENTRY.wing + spacing * LOBBY.extraWing }
}

function forecourt(ctx: CanvasRenderingContext2D, night: boolean, industrial: boolean, variant: number, finish: number): void {
  const { y, depth, inset, length, bollard } = ENTRY
  const { color, posts, span, wing } = industrial ? loadingLights(variant, finish) : lobbyLights(variant, finish)
  ctx.translate(0, y)
  ctx.fillStyle = night ? '#091625' : '#344349'
  ctx.fillRect(-span * HALF, 0, span, depth)
  ctx.fillStyle = night ? color[0] : '#aabfc3'
  ctx.fillRect(-span * HALF, inset, span, inset)
  for (const side of posts) {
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

// Registered to roof features in lot coordinates. Beacon spill is baked once.
const ROOF_LIGHTS: Partial<Record<DistrictFeature, Record<number, readonly {
  x: number; y: number; kind: 'beacon' | 'work' | 'azure'
}[]>>> = {
  'downtown-block': {
    2: [{ x: -24, y: -8, kind: 'azure' }, { x: 24, y: -8, kind: 'azure' }],
    7: [{ x: 0, y: -32, kind: 'beacon' }, { x: 0, y: -1, kind: 'beacon' }],
  },
  'freight-block': {
    3: [{ x: -28, y: -26, kind: 'beacon' }, { x: 12, y: -16, kind: 'beacon' }],
    4: [{ x: 0, y: -24, kind: 'work' }],
    5: [{ x: 11, y: 1, kind: 'work' }],
    6: [{ x: -22, y: -10, kind: 'work' }, { x: 22, y: -10, kind: 'work' }],
    7: [{ x: -26, y: -35, kind: 'beacon' }, { x: 26, y: -35, kind: 'beacon' }],
    8: [{ x: 22, y: -29, kind: 'work' }],
    10: [{ x: -15, y: -35, kind: 'beacon' }, { x: 9, y: -35, kind: 'beacon' }],
  },
}

function roofLights(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number): void {
  const lights = ROOF_LIGHTS[feature]?.[variant]
  if (!lights) return
  for (const { x, y, kind } of lights) {
    ctx.save()
    ctx.translate(x, y)
    glow(ctx, kind === 'beacon' ? LIGHT.marker : LIGHT.lamp, LIGHT[kind])
    ctx.restore()
  }
}

/** Street furniture is part of the lot stamp and shares its cache entry. */
export function dressFrontage(ctx: CanvasRenderingContext2D, feature: DistrictFeature, variant: number, night: boolean, finish = 0): void {
  ctx.save()
  if (night) roofLights(ctx, feature, variant)
  if (feature === 'old-town-block') {
    houseSteps(ctx, variant, night)
    cafe(ctx, variant, night, finish)
    lantern(ctx, variant, night, finish)
  } else forecourt(ctx, night, feature === 'freight-block', variant, finish)
  ctx.restore()
}
