import { raisedCutout } from '../raisedCutout'
import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { createGroundTileRandom } from '../groundTexture'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'
import { drawShopper } from '../zoneArtCrowd'
import { meadowLight, plant } from './planting'

type Context = CanvasRenderingContext2D
interface Stall extends Vector2 {
  readonly angle: number
  readonly color: string
  readonly crop: string
}

const HALF = .5
const QUARTER_TURN = TAU * HALF * HALF
const ORIGIN = { x: 0, y: 0 }
const LINEN = '#f4e2b7'
const CANVAS = { red: '#b55040', teal: '#4d8c83', honey: '#d4a14b', indigo: '#678190' }
const CROPS = { apple: '#d55f39', pear: '#c5b64e', greens: '#7c9c53', plum: '#986275' }

const SHOPPERS = [
  { x: -18, y: -10, turn: -.13 }, { x: 16, y: -11, turn: .23 },
  { x: -17, y: 20, turn: -1.67 }, { x: 18, y: 21, turn: .95 },
] as const
const PLANS = [
  { fountain: { x: 0, y: 6 }, stalls: [
    { x: -23, y: -30, angle: 0, color: CANVAS.red, crop: CROPS.apple }, { x: 23, y: -30, angle: 0, color: CANVAS.teal, crop: CROPS.greens },
    { x: -35, y: 9, angle: -QUARTER_TURN, color: CANVAS.honey, crop: CROPS.pear }, { x: 35, y: 11, angle: QUARTER_TURN, color: CANVAS.red, crop: CROPS.plum },
  ] },
  { fountain: { x: 6, y: 4 }, stalls: [
    { x: -21, y: -29, angle: 0, color: CANVAS.teal, crop: CROPS.greens }, { x: 16, y: -31, angle: 0, color: CANVAS.honey, crop: CROPS.pear },
    { x: -34, y: 12, angle: -QUARTER_TURN, color: CANVAS.indigo, crop: CROPS.plum },
  ] },
  { fountain: { x: -5, y: 2 }, stalls: [
    { x: -23, y: -29, angle: 0, color: CANVAS.honey, crop: CROPS.pear }, { x: 23, y: -29, angle: 0, color: CANVAS.red, crop: CROPS.apple },
    { x: 34, y: 10, angle: QUARTER_TURN, color: CANVAS.teal, crop: CROPS.greens },
  ] },
  { fountain: { x: 0, y: 8 }, stalls: [
    { x: -22, y: -28, angle: 0, color: CANVAS.red, crop: CROPS.plum }, { x: 21, y: -29, angle: 0, color: CANVAS.indigo, crop: CROPS.greens },
    { x: -35, y: 13, angle: -QUARTER_TURN, color: CANVAS.teal, crop: CROPS.apple }, { x: 35, y: 8, angle: QUARTER_TURN, color: CANVAS.honey, crop: CROPS.pear },
  ] },
] as const satisfies readonly { readonly fountain: Vector2; readonly stalls: readonly Stall[] }[]

const LOT = { x: 0, y: 0, rx: 62, ry: 59, shade: .45 }
const COURT = {
  rx: 53, ry: 51, rim: .76, band: .89, gritSeed: 0x72e8, gritCount: 158, gritReach: .9, gritSize: 1.65,
  day: ['#c7b18c', '#b29b77de', '#a9916470', '#99835a00'],
  night: ['#77796c', '#646b62e5', '#6d685468', '#53534200'],
  dayGrit: ['#ead3a26e', '#7d674e69', '#d4c6a8af'],
  nightGrit: ['#d8cfa852', '#322d366a', '#bfb8a655'],
} as const
const PATH = {
  start: 31, end: 70, halfWidth: 9.5, shoulder: 1.8, fade: .77,
  day: ['#bda27a', '#b59c74cf', '#a78d6700'],
  night: ['#6e7060', '#6d6a558e', '#5d594600'],
  setts: [
    { x: -4.2, y: 37, rx: 4.1, ry: 2.7 }, { x: 4.7, y: 37.7, rx: 3.7, ry: 2.4 },
    { x: -.3, y: 43.3, rx: 5.2, ry: 2.6 }, { x: -3.9, y: 49.8, rx: 3.6, ry: 2.1 },
    { x: 4.2, y: 50.4, rx: 3.5, ry: 2.3 }, { x: .8, y: 56, rx: 3.3, ry: 1.9 },
  ],
} as const
const KERB = {
  count: 37, rx: 44, ry: 41, entranceGap: .45, width: 5.6, depth: 3.7, rounding: .8, relief: .7,
  stone: ['#cabea2', '#beb196', '#a99c83', '#d3c2a6'],
} as const

const AWNING = {
  rise: 3.8, width: 26.4, depth: 14.4, height: 20, corner: 1, stripe: 3.3, pitch: 6.6, ridge: .24, fold: .76,
  hem: 2, seam: .55, shadow: { x: 2, y: 3, rx: 17, ry: 14, alpha: .82 },
  fabric: ['#fff4cc51', '#fff4cc12', '#432c1e18', '#36292071'],
  duskFabric: ['#a5d6cc28', '#a5d6cc09', '#141e2e22', '#15152490'],
} as const
const COUNTER = { x: -12.2, y: 7, width: 24.4, depth: 6.4, ledge: 1.1, post: 2.2 }
const CRATE = {
  gap: 8, y: 10, rx: 3.4, ry: 2.3, trim: .62, corner: .5,
  fruit: [
    { x: -1.9, y: -.85, rx: .78, ry: .76 }, { x: .15, y: -.7, rx: .88, ry: .82 },
    { x: 1.8, y: -.7, rx: .7, ry: .67 }, { x: -.9, y: .73, rx: .88, ry: .78 },
    { x: 1.1, y: .7, rx: .87, ry: .78 },
  ],
} as const

const BASIN = {
  shadow: { x: 1.8, y: 2.7, rx: 15, ry: 14, shade: .88 },
  footing: 12.2, ring: 10.8, water: 8.1, plinth: 2.25,
  ripple: 4.4, rippleGap: 1.5, shimmer: .64, rippleStart: .29, rippleEnd: .8, jet: .85,
}
const FESTOONS = {
  spans: [{ endX: 42, y: -34, sag: -8 }, { endX: 37, y: 30, sag: 9 }],
  bulbs: 7, inset: .09,
  cable: .72, mount: 1.5, cap: .88, rim: 1.46, glass: 1.05, halo: 9.7, pool: 13.4, ambient: .35,
} as const

function roundedRect(ctx: Context, { x, y }: Vector2, width: number, depth: number, corner: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, width, depth, corner)
  ctx.fill()
}

function disk(ctx: Context, center: Vector2, radius: number, paint: string | CanvasGradient): void {
  fillArtEllipse(ctx, { ...center, rx: radius, ry: radius }, paint)
}

function entrancePath(ctx: Context, night: boolean): void {
  const { start, end, halfWidth, shoulder, fade, setts } = PATH
  const [surface, tail, clear] = night ? PATH.night : PATH.day
  const trail = ctx.createLinearGradient(0, start, 0, end)
  trail.addColorStop(0, surface)
  trail.addColorStop(fade, tail)
  trail.addColorStop(1, clear)
  ctx.fillStyle = trail
  ctx.beginPath()
  ctx.moveTo(-halfWidth - shoulder, start)
  ctx.bezierCurveTo(-halfWidth, end, -halfWidth, start, -halfWidth + shoulder, end)
  ctx.lineTo(halfWidth - shoulder, end)
  ctx.bezierCurveTo(halfWidth, start, halfWidth, end, halfWidth + shoulder, start)
  ctx.fill()
  for (const sett of setts) {
    fillArtEllipse(ctx, sett, reliefFill(ctx, sett, { albedo: '#c9b99c', finish: 'stone' }, night, KERB.relief))
  }
}

function grit(ctx: Context, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, COURT.gritSeed)
  const dust = night ? COURT.nightGrit : COURT.dayGrit
  for (let index = 0; index < COURT.gritCount; index++) {
    const angle = random() * TAU
    const radius = Math.sqrt(random()) * COURT.gritReach
    const x = Math.cos(angle) * radius * COURT.rx
    const y = Math.sin(angle) * radius * COURT.ry
    const rx = HALF + random() * COURT.gritSize
    fillArtEllipse(ctx, { x, y, rx, ry: rx * HALF }, dust[index % dust.length] ?? dust[0])
  }
}

function court(ctx: Context, variant: number, night: boolean): void {
  const { rx, ry, rim, band } = COURT
  const [surface, edge, halo, clear] = night ? COURT.night : COURT.day
  ctx.save()
  ctx.scale(rx, ry)
  const apron = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  apron.addColorStop(0, surface)
  apron.addColorStop(rim, edge)
  apron.addColorStop(band, halo)
  apron.addColorStop(1, clear)
  disk(ctx, ORIGIN, 1, apron)
  ctx.restore()
  grit(ctx, variant, night)
  for (let index = 0; index < KERB.count; index++) {
    const angle = index * TAU / KERB.count
    if (Math.abs(angle - QUARTER_TURN) < KERB.entranceGap) continue
    const stone = KERB.stone[index % KERB.stone.length] ?? KERB.stone[0]
    ctx.save()
    ctx.translate(Math.cos(angle) * KERB.rx, Math.sin(angle) * KERB.ry)
    ctx.rotate(angle + QUARTER_TURN)
    ctx.fillStyle = flatArtColor('#87755e', night)
    const sett = { x: -KERB.width * HALF, y: -KERB.depth * HALF }
    roundedRect(ctx, { ...sett, y: sett.y + KERB.rounding }, KERB.width, KERB.depth, KERB.rounding)
    ctx.fillStyle = flatArtColor(stone, night)
    roundedRect(ctx, sett, KERB.width, KERB.depth, KERB.rounding)
    ctx.restore()
  }
}

function crates(ctx: Context, crop: string, night: boolean): void {
  const { gap, y, rx, ry, trim, corner, fruit } = CRATE
  const innerX = rx - trim
  const innerY = ry - trim
  for (const x of [-gap, 0, gap]) {
    ctx.fillStyle = flatArtColor('#a87543', night)
    roundedRect(ctx, { x: x - rx, y: y - ry }, rx + rx, ry + ry, corner)
    ctx.fillStyle = flatArtColor('#53402f', night)
    ctx.fillRect(x - innerX, y - innerY, innerX + innerX, innerY + innerY)
    const ripeness = x === 0 ? crop : x < 0 ? CROPS.greens : CROPS.pear
    const produce = flatArtColor(ripeness, night)
    for (const pip of fruit) {
      fillArtEllipse(ctx, { ...pip, x: x + pip.x, y: y + pip.y }, produce)
    }
  }
}

function awning(ctx: Context, color: string, night: boolean): void {
  const { width, depth, corner, stripe, pitch, ridge, fold, hem, seam } = AWNING
  const x = -width * HALF
  const y = -depth * HALF
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, width, depth + hem, corner)
  ctx.fillStyle = flatArtColor(LINEN, night)
  raisedCutout(ctx, AWNING.rise, night, () => ctx.fill())
  ctx.clip()
  ctx.fillStyle = flatArtColor(color, night)
  for (let left = x; left < -x; left += pitch) {
    ctx.fillRect(left, y, stripe, depth + hem)
  }
  const [edgeLight, sun, valleyShade, shade] = night ? AWNING.duskFabric : AWNING.fabric
  const cloth = ctx.createLinearGradient(0, y, 0, y + depth)
  cloth.addColorStop(0, edgeLight)
  cloth.addColorStop(ridge, sun)
  cloth.addColorStop(fold, valleyShade)
  cloth.addColorStop(1, shade)
  ctx.fillStyle = cloth
  ctx.fillRect(x, y, width, depth)
  ctx.fillStyle = shade
  ctx.fillRect(x, y + depth, width, seam)
  ctx.restore()
}

function stall(ctx: Context, { x, y, angle, color, crop }: Stall, night: boolean, baseOnly: boolean): void {
  const { width, depth, height, corner, shadow } = AWNING
  softArtShadow(ctx, { ...shadow, x: x + shadow.x, y: y + shadow.y }, night, shadow.alpha)
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.fillStyle = flatArtColor('#60442f', night)
  roundedRect(ctx, { x: -width * HALF + corner, y: -depth * HALF }, width - corner - corner, height, corner)
  ctx.fillStyle = flatArtColor('#c19a68', night)
  ctx.fillRect(COUNTER.x, COUNTER.y, COUNTER.width, COUNTER.depth)
  ctx.fillStyle = flatArtColor('#795337', night)
  ctx.fillRect(COUNTER.x, COUNTER.y + COUNTER.depth - COUNTER.ledge, COUNTER.width, COUNTER.ledge)
  crates(ctx, crop, night)
  ctx.fillStyle = flatArtColor('#684831', night)
  ctx.fillRect(COUNTER.x, COUNTER.y - COUNTER.post, COUNTER.post, COUNTER.depth + COUNTER.post)
  ctx.fillRect(-COUNTER.x - COUNTER.post, COUNTER.y - COUNTER.post, COUNTER.post, COUNTER.depth + COUNTER.post)
  if (!baseOnly) awning(ctx, color, night)
  ctx.restore()
}

function fountain(ctx: Context, center: Vector2, night: boolean): void {
  const { shadow, footing, ring, water, plinth, ripple, rippleGap, shimmer, rippleStart, rippleEnd, jet } = BASIN
  softArtShadow(ctx, { ...shadow, x: center.x + shadow.x, y: center.y + shadow.y }, night, shadow.shade)
  disk(ctx, center, footing, flatArtColor('#817665', night))
  const coping = { ...center, rx: ring, ry: ring }
  disk(ctx, center, ring, reliefFill(ctx, coping, { albedo: '#d6ceb5', finish: 'stone' }, night))
  const basin = { ...center, rx: water, ry: water }
  disk(ctx, center, water, reliefFill(ctx, basin, { albedo: '#489b93', finish: 'stone' }, night, -1))
  ctx.strokeStyle = night ? '#9bd6cc99' : '#dcf4d5bb'
  ctx.lineWidth = shimmer
  for (const radius of [ripple, ripple + rippleGap]) {
    ctx.beginPath()
    ctx.arc(center.x, center.y, radius, -rippleEnd * TAU, -rippleStart * TAU)
    ctx.stroke()
  }
  disk(ctx, center, plinth, flatArtColor('#c9d3be', night))
  disk(ctx, center, jet, night ? '#afe4dc' : '#fff9dc')
}

function stringLights(ctx: Context, night: boolean): void {
  const { spans, bulbs, inset, cable, mount, cap, rim, glass, halo, pool, ambient } = FESTOONS
  const opacity = ctx.globalAlpha
  const bulbSpacing = (1 - inset - inset) / (bulbs - 1)
  for (const { endX, y, sag } of spans) {
    ctx.strokeStyle = flatArtColor('#594537', night)
    ctx.lineWidth = cable
    ctx.beginPath()
    ctx.moveTo(-endX, y)
    ctx.quadraticCurveTo(0, y + sag, endX, y)
    ctx.stroke()
    for (const x of [-endX, endX]) {
      disk(ctx, { x, y }, mount, flatArtColor('#5b4434', night))
      disk(ctx, { x, y }, cap, flatArtColor('#cba370', night))
    }
    for (let index = 0; index < bulbs; index++) {
      const t = inset + index * bulbSpacing
      const lamp = { x: -endX + endX * (t + t), y: y + (t + t) * (1 - t) * sag }
      if (night) {
        ctx.globalAlpha = opacity * ambient
        meadowLight(ctx, lamp.x, lamp.y + rim, pool, true)
        ctx.globalAlpha = opacity
        meadowLight(ctx, lamp.x, lamp.y, halo, true)
      } else {
        disk(ctx, lamp, rim, '#735749')
        disk(ctx, lamp, glass, '#fff0bc')
      }
    }
  }
}

/** Village lots face the street along the positive local y-axis. */
export function drawMarketTop(ctx: Context, variant: number, night: boolean): void {
  for (const { x, y, angle, color } of (PLANS[variant] ?? PLANS[0]).stalls) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    awning(ctx, color, night)
    ctx.restore()
  }
  stringLights(ctx, night)
}

export function drawMarket(ctx: Context, variant: number, night: boolean, baseOnly = false): void {
  const index = Math.abs(Math.trunc(variant)) % PLANS.length
  const plan = PLANS[index] ?? PLANS[0]
  ctx.save()
  softArtShadow(ctx, LOT, night, LOT.shade)
  entrancePath(ctx, night)
  court(ctx, index, night)
  fountain(ctx, plan.fountain, night)
  for (const vendor of plan.stalls) stall(ctx, vendor, night, baseOnly)
  for (const [i, place] of SHOPPERS.entries()) {
    if (i !== index) drawShopper(ctx, place, (index + i) % SHOPPERS.length, night)
  }
  plant(ctx, 'lupine', night, { x: -36, y: 34, size: 26 })
  plant(ctx, 'daisy', night, { x: 38, y: 31, size: 24 })
  plant(ctx, 'fern', night, { x: 0, y: -42, size: 23 })
  if (!baseOnly) stringLights(ctx, night)
  ctx.restore()
}
