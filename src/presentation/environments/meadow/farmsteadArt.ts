import type { Vector2 } from '@/domain/model'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from '../groundTexture'
import { fillArtEllipse, flatArtColor, softArtShadow, zoneMaterialColor } from '../zoneArtMaterials'
import { meadowLight, plant } from './planting'

type Context = CanvasRenderingContext2D
type Random = () => number

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface Roof extends Box {
  readonly ridge: number
  readonly paint: string
  readonly trim: string
  readonly fixtures: readonly (Box & { readonly finish: 'vent' | 'tin' })[]
}

interface Farmstead {
  readonly roof: Roof
  readonly fence: readonly (readonly Vector2[])[]
  readonly gate: readonly [hinge: Vector2, tip: Vector2]
  readonly approach: Vector2
  readonly lamp: Vector2
  readonly trough: { readonly at: Vector2; readonly turn: number }
  readonly hay: { readonly at: Vector2; readonly turn: number }
}

const HALF = .5
const QUARTER_TURN = Math.PI * HALF
const PLANS: readonly [Farmstead, Farmstead, Farmstead, Farmstead] = [
  {
    roof: {
      x: -38, y: -44, width: 66, height: 48, ridge: 23, paint: '#ae5845', trim: '#804239',
      fixtures: [
        { x: 12, y: 26, width: 12, height: 9, finish: 'tin' },
        { x: 47, y: 9, width: 7, height: 4, finish: 'vent' },
      ],
    },
    fence: [[{ x: -35, y: 5 }, { x: -39, y: 16 }, { x: -39, y: 36 }, { x: -9, y: 36 }], [{ x: 26, y: 3 }, { x: 43, y: 3 }, { x: 43, y: 36 }, { x: 12, y: 36 }]],
    gate: [{ x: -9, y: 36 }, { x: 4, y: 24 }], approach: { x: 2, y: 38 }, lamp: { x: 12, y: 36 },
    trough: { at: { x: 32, y: 18 }, turn: QUARTER_TURN }, hay: { at: { x: -23, y: 22 }, turn: .13 },
  },
  {
    roof: {
      x: -45, y: -43, width: 62, height: 46, ridge: 18, paint: '#668991', trim: '#48676e',
      fixtures: [
        { x: 13, y: 24, width: 9, height: 5, finish: 'vent' },
        { x: 40, y: 25, width: 8, height: 5, finish: 'vent' },
      ],
    },
    fence: [[{ x: -42, y: 4 }, { x: -42, y: 40 }, { x: 3, y: 40 }], [{ x: 15, y: -8 }, { x: 42, y: -8 }, { x: 46, y: 2 }, { x: 46, y: 30 }, { x: 24, y: 40 }]],
    gate: [{ x: 24, y: 40 }, { x: 8, y: 29 }], approach: { x: 14, y: 41 }, lamp: { x: 3, y: 40 },
    trough: { at: { x: 31, y: 6 }, turn: -.06 }, hay: { at: { x: -24, y: 23 }, turn: -.2 },
  },
  {
    roof: {
      x: -36, y: -44, width: 72, height: 44, ridge: 26, paint: '#87877a', trim: '#5b655a',
      fixtures: [
        { x: 9, y: 8, width: 13, height: 12, finish: 'tin' },
        { x: 49, y: 29, width: 9, height: 7, finish: 'tin' },
      ],
    },
    fence: [[{ x: -33, y: 0 }, { x: -45, y: 9 }, { x: -45, y: 36 }, { x: -27, y: 42 }], [{ x: 33, y: 0 }, { x: 43, y: 0 }, { x: 43, y: 28 }, { x: 29, y: 42 }, { x: -6, y: 42 }]],
    gate: [{ x: -27, y: 42 }, { x: -22, y: 26 }], approach: { x: -17, y: 42 }, lamp: { x: -6, y: 42 },
    trough: { at: { x: -34, y: 19 }, turn: QUARTER_TURN }, hay: { at: { x: 24, y: 23 }, turn: .22 },
  },
  {
    roof: {
      x: -24, y: -44, width: 69, height: 48, ridge: 20, paint: '#bd884c', trim: '#8d6035',
      fixtures: [
        { x: 10, y: 27, width: 11, height: 12, finish: 'tin' },
        { x: 50, y: 11, width: 7, height: 5, finish: 'vent' },
      ],
    },
    fence: [[{ x: -21, y: -9 }, { x: -42, y: -9 }, { x: -45, y: 7 }, { x: -45, y: 28 }, { x: -31, y: 40 }, { x: -14, y: 40 }], [{ x: 42, y: 4 }, { x: 43, y: 32 }, { x: 34, y: 40 }, { x: 9, y: 40 }]],
    gate: [{ x: 9, y: 40 }, { x: -2, y: 24 }], approach: { x: -2, y: 40 }, lamp: { x: -14, y: 40 },
    trough: { at: { x: -30, y: 7 }, turn: QUARTER_TURN }, hay: { at: { x: 27, y: 23 }, turn: -.12 },
  },
]

const GROUND = {
  seed: 0x1c97, apronDepth: 9, inset: 3, shoulder: .46, trackOffset: 3.8,
  scuffs: 47, scatterWidth: 40, scatterDepth: 36, grain: .9, grainRange: 1.5, darkEvery: 3,
  shelterRadius: { x: 45, y: 22 }, yardRadius: { x: 23, y: 24 },
  leftTrack: { x: 6, y: 20 }, rightTrack: { x: 7, y: 21 },
}

const FENCE = {
  rail: '#9a7954', rim: '#cfb288', post: '#7b593b', cap: '#ba976a', endGrain: '#e2be8c', strap: '#4a4b42',
  beam: 1.55, highlight: .5, pitch: 13, postSize: 3.5, ring: .6, nail: .45, cast: 1.75,
}

const EAVE = {
  rise: 8, nightRise: 3, shadowFade: .68, shadow: .47, edge: 1.25, ridge: 2.4, underCap: 1.65, capLight: .72,
  sheet: 5.4, seam: .65, lap: 1.35, eaveWear: 4, flecks: 51, slope: .39, lightTrim: '#dbb9a0',
}

const HARDWARE = {
  flash: '#babfb3', patch: '#8f978c', patchOxide: '#795741', vent: '#666d64', louver: '#b9bcb0',
  depth: .78, lip: .55, screw: .65, ventGap: 1.8,
}

const TROUGH = { width: 21, depth: 8.4, rim: 1.15, leg: 3.4, curve: 2.55, ripple: .58, tap: 1.45, shade: .73 }
const HAY = { seed: 0x7302, width: 13, depth: 8, offset: 3.1, fibers: 27, twist: 1.8, tie: .7, shade: .67 }
const LAMP = { halo: 11, case: 2.4, cap: 1.55, pin: .6 }
const PAIR = 2

function fillBox(ctx: Context, box: Box, fill: string | CanvasGradient, radius = 0): void {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.width, box.height, radius)
  ctx.fill()
}

function soilPatch(ctx: Context, x: number, y: number, size: Vector2, night: boolean): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size.x, size.y)
  const dust = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  dust.addColorStop(0, night ? '#51483da8' : '#947854c8')
  dust.addColorStop(GROUND.shoulder, night ? '#57534651' : '#a78f5e73')
  dust.addColorStop(1, '#90774800')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: 1, ry: 1 }, dust)
  ctx.restore()
}

function yard(ctx: Context, plan: Farmstead, random: Random, night: boolean): void {
  const { roof, approach: { x: gateX, y: gateY } } = plan
  const mouthX = roof.x + roof.width * HALF
  const mouthY = roof.y + roof.height
  soilPatch(ctx, mouthX, mouthY + GROUND.apronDepth, GROUND.shelterRadius, night)
  soilPatch(ctx, gateX, gateY - GROUND.apronDepth, GROUND.yardRadius, night)
  soilPatch(ctx, gateX - GROUND.trackOffset, gateY + GROUND.apronDepth, GROUND.leftTrack, night)
  soilPatch(ctx, gateX + GROUND.trackOffset, gateY + GROUND.apronDepth, GROUND.rightTrack, night)

  const dark = night ? '#171e2367' : '#4f442b75'
  const pale = night ? '#a7a08834' : '#dbc18967'
  for (let i = 0; i < GROUND.scuffs; i++) {
    const progress = random()
    const x = mouthX + (gateX - mouthX) * progress + (random() - HALF) * GROUND.scatterWidth
    const y = mouthY + progress * GROUND.scatterDepth
    const grain = GROUND.grain + random() * GROUND.grainRange
    fillArtEllipse(ctx, { x, y, rx: grain, ry: grain * HALF }, i % GROUND.darkEvery ? pale : dark)
  }

  const slab = {
    x: roof.x + GROUND.inset, y: mouthY - EAVE.edge, width: roof.width - PAIR * GROUND.inset,
    height: GROUND.apronDepth,
  }
  fillBox(ctx, slab, night ? '#696a5c8a' : '#ab9f84ab', EAVE.edge)
  ctx.fillStyle = night ? '#323a39a6' : '#574b38a6'
  ctx.fillRect(slab.x, slab.y + slab.height - EAVE.seam, slab.width, EAVE.seam)
}

function roofShadow(ctx: Context, roof: Roof, night: boolean): void {
  const { x, y, width, height } = roof
  const cast = projectSunShadow({ x: 0, y: 0 }, night ? EAVE.nightRise : EAVE.rise)
  const right = x + width
  const bottom = y + height
  const shadow = ctx.createLinearGradient(x, y, x + cast.x, bottom + cast.y)
  shadow.addColorStop(0, night ? '#0209178f' : '#18201ac7')
  shadow.addColorStop(EAVE.shadowFade, night ? '#030a1884' : '#182319a8')
  shadow.addColorStop(1, night ? '#060e204f' : '#23312260')
  softArtShadow(ctx, { x: x + width * HALF + cast.x, y: bottom, rx: width * HALF + cast.x, ry: cast.y + EAVE.rise }, night, EAVE.shadow)
  ctx.fillStyle = shadow
  ctx.beginPath()
  ctx.moveTo(right, y)
  ctx.lineTo(right + cast.x, y + cast.y)
  ctx.lineTo(right + cast.x, bottom + cast.y)
  ctx.lineTo(x + cast.x, bottom + cast.y)
  ctx.lineTo(x, bottom)
  ctx.closePath()
  ctx.fill()
}

function post(ctx: Context, x: number, y: number, night: boolean): void {
  const { postSize, ring, nail } = FENCE
  const side = postSize * HALF
  ctx.fillStyle = flatArtColor(FENCE.post, night)
  ctx.fillRect(x - side, y - side, postSize, postSize)
  ctx.fillStyle = flatArtColor(FENCE.cap, night)
  ctx.fillRect(x - side, y - side, postSize - ring, postSize - ring)
  ctx.fillStyle = flatArtColor(FENCE.endGrain, night)
  ctx.fillRect(x - side, y - side, postSize - ring, ring)
  ctx.fillStyle = flatArtColor(FENCE.strap, night)
  ctx.fillRect(x - nail, y, nail, nail)
}

function strokeRail(ctx: Context, from: Vector2, to: Vector2, width: number, paint: string): void {
  ctx.strokeStyle = paint
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
}

function beam(ctx: Context, from: Vector2, to: Vector2, night: boolean): void {
  const { beam: width, cast, highlight } = FENCE
  const { x: x1, y: y1 } = from
  const { x: x2, y: y2 } = to
  strokeRail(ctx, { x: x1 + cast, y: y1 + cast }, { x: x2 + cast, y: y2 + cast }, width, night ? '#0a13203d' : '#252d2373')
  strokeRail(ctx, from, to, width, flatArtColor(FENCE.rail, night))
  strokeRail(ctx, { x: x1, y: y1 - highlight }, { x: x2, y: y2 - highlight }, highlight, flatArtColor(FENCE.rim, night))
}

function fenceRun(ctx: Context, [start, ...corners]: readonly Vector2[], night: boolean): void {
  if (!start) return
  let from = start
  for (const to of corners) {
    beam(ctx, from, to, night)
    const { x, y } = from
    const dx = to.x - x
    const dy = to.y - y
    const spans = Math.max(1, Math.ceil(Math.hypot(dx, dy) / FENCE.pitch))
    for (let i = 0; i <= spans; i++) {
      post(ctx, x + dx * i / spans, y + dy * i / spans, night)
    }
    from = to
  }
}

function paddock(ctx: Context, plan: Farmstead, night: boolean): void {
  for (const run of plan.fence) fenceRun(ctx, run, night)
  const [hinge, tip] = plan.gate
  beam(ctx, hinge, tip, night)
  post(ctx, hinge.x, hinge.y, night)
  fillArtEllipse(ctx, { ...tip, rx: FENCE.ring, ry: FENCE.ring }, flatArtColor(FENCE.strap, night))
  for (const x of [plan.roof.x + GROUND.inset, plan.roof.x + plan.roof.width - GROUND.inset]) {
    post(ctx, x, plan.roof.y + plan.roof.height + FENCE.highlight, night)
  }
}

function roofFace(ctx: Context, box: Box, paint: string, slope: number, night: boolean): void {
  const material = { albedo: paint, finish: 'cloth' } as const
  const wash = ctx.createLinearGradient(box.x, box.y, box.x, box.y + box.height)
  const light = `rgb(${zoneMaterialColor(material, { x: 0, y: slope }, night).join(' ')})`
  const edge = `rgb(${zoneMaterialColor(material, { x: -EAVE.seam, y: slope }, night).join(' ')})`
  wash.addColorStop(0, light)
  wash.addColorStop(1, edge)
  fillBox(ctx, box, wash)
}

function roofPanels(ctx: Context, roof: Roof, random: Random, night: boolean): void {
  const { x, y, width, height, ridge } = roof
  const { sheet, seam, lap, eaveWear, flecks } = EAVE
  const rust = night ? '#4c403e92' : '#62351d9c'
  const pale = night ? '#b1bfaa68' : '#f3d4ac76'
  for (let dx = sheet; dx < width - lap; dx += sheet) {
    const drift = random()
    ctx.fillStyle = night ? '#1524345f' : '#35271966'
    ctx.fillRect(x + dx, y, seam, height)
    ctx.fillStyle = pale
    ctx.fillRect(x + dx + seam, y, seam * HALF, height)
    ctx.fillStyle = rust
    ctx.fillRect(x + dx + seam, y + height - eaveWear * drift, lap, eaveWear * drift)
  }
  for (let i = 0; i < flecks; i++) {
    const dx = x + seam + (width - lap) * random()
    const dy = y + seam + (height - lap) * random()
    ctx.fillStyle = dy < y + ridge ? pale : rust
    ctx.fillRect(dx, dy, seam * random(), eaveWear * random())
  }
}

function roofFixture(ctx: Context, roof: Roof, fixture: Roof['fixtures'][number], night: boolean): void {
  const { finish, width, height } = fixture
  const x = roof.x + fixture.x
  const y = roof.y + fixture.y
  const { depth, lip, screw, ventGap } = HARDWARE
  ctx.fillStyle = night ? '#091323aa' : '#382b22a6'
  ctx.fillRect(x + depth, y + depth, width, height)
  ctx.fillStyle = flatArtColor(finish === 'vent' ? HARDWARE.vent : HARDWARE.patch, night)
  ctx.fillRect(x, y, width, height)
  ctx.fillStyle = flatArtColor(HARDWARE.flash, night)
  ctx.fillRect(x, y, width, lip)
  if (finish === 'tin') {
    ctx.fillStyle = flatArtColor(HARDWARE.patchOxide, night)
    ctx.fillRect(x, y + height - lip, width, lip)
    ctx.fillRect(x + lip, y + lip, screw, screw)
    ctx.fillRect(x + width - screw - lip, y + height - screw - lip, screw, screw)
    return
  }
  ctx.fillStyle = flatArtColor(HARDWARE.louver, night)
  for (let dx = ventGap; dx < width - lip; dx += ventGap) {
    ctx.fillRect(x + dx, y + depth, lip, height - depth - lip)
  }
}

function shelter(ctx: Context, roof: Roof, random: Random, night: boolean): void {
  const { x, y, width, height, ridge, paint, trim } = roof
  const peak = y + ridge
  roofFace(ctx, { x, y, width, height: ridge }, paint, EAVE.slope, night)
  roofFace(ctx, { x, y: peak, width, height: height - ridge }, paint, -EAVE.slope, night)
  roofPanels(ctx, roof, random, night)
  ctx.fillStyle = flatArtColor(trim, night)
  ctx.fillRect(x, y + height - EAVE.edge, width, EAVE.edge)
  ctx.fillRect(x, peak + EAVE.capLight, width, EAVE.underCap)
  ctx.fillStyle = flatArtColor(paint, night)
  ctx.fillRect(x, peak - EAVE.ridge * HALF, width, EAVE.ridge)
  ctx.fillStyle = flatArtColor(EAVE.lightTrim, night)
  ctx.fillRect(x, y, width, EAVE.seam)
  ctx.fillRect(x, peak - EAVE.ridge * HALF, width, EAVE.capLight)
  for (const fixture of roof.fixtures) roofFixture(ctx, roof, fixture, night)
}

function waterTrough(ctx: Context, { at, turn }: Farmstead['trough'], night: boolean): void {
  const { width, depth, rim, curve, ripple, leg, tap, shade } = TROUGH
  const x = -width * HALF
  const y = -depth * HALF
  ctx.save()
  ctx.translate(at.x, at.y)
  ctx.rotate(turn)
  softArtShadow(ctx, { x: rim, y: rim, rx: width * HALF + leg, ry: depth }, night, shade)
  ctx.fillStyle = flatArtColor('#66543e', night)
  ctx.fillRect(x + leg, y - rim, leg, depth + PAIR * rim)
  ctx.fillRect(-x - PAIR * leg, y - rim, leg, depth + PAIR * rim)
  fillBox(ctx, { x, y, width, height: depth }, flatArtColor('#a8b2a4', night), curve)
  fillBox(ctx, { x: x + rim, y: y + rim, width: width - PAIR * rim, height: depth - PAIR * rim }, flatArtColor('#375656', night), curve - rim)
  ctx.fillStyle = flatArtColor('#7fada3', night)
  ctx.fillRect(x + leg, y + leg, width - PAIR * leg, ripple)
  ctx.fillRect(0, rim, leg, ripple)
  fillArtEllipse(ctx, { x: -x - leg + rim, y: 0, rx: tap, ry: rim }, flatArtColor('#827650', night))
  ctx.restore()
}

function strawBlock(ctx: Context, x: number, y: number, random: Random, night: boolean): void {
  const { width, depth, fibers, twist, tie } = HAY
  fillBox(ctx, { x, y: y + tie, width, height: depth }, flatArtColor('#7a5d36', night), tie)
  fillBox(ctx, { x, y, width, height: depth - tie }, flatArtColor('#b08c4e', night), tie)
  const pale = flatArtColor('#cfaf6a', night)
  const dark = flatArtColor('#91764a', night)
  for (let i = 0; i < fibers; i++) {
    ctx.fillStyle = i % PAIR ? pale : dark
    ctx.fillRect(x + (width - twist) * random(), y + (depth - twist) * random(), twist * random(), tie * HALF)
  }
  ctx.fillStyle = dark
  ctx.fillRect(x + twist, y, tie, depth - tie)
  ctx.fillRect(x + width - twist - tie, y, tie, depth - tie)
}

function hayStack(ctx: Context, { at, turn }: Farmstead['hay'], variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, HAY.seed)
  const { width, depth, offset, shade } = HAY
  ctx.save()
  ctx.translate(at.x, at.y)
  ctx.rotate(turn)
  softArtShadow(ctx, { x: offset, y: offset, rx: width, ry: depth }, night, shade)
  strawBlock(ctx, -width * HALF - offset, -depth * HALF + offset, random, night)
  strawBlock(ctx, -width * HALF, -depth * HALF - offset, random, night)
  ctx.restore()
}

function lantern(ctx: Context, { x, y }: Vector2, night: boolean): void {
  fillArtEllipse(ctx, { x, y, rx: LAMP.case, ry: LAMP.case }, flatArtColor('#53432f', night))
  fillArtEllipse(ctx, { x, y, rx: LAMP.cap, ry: LAMP.cap }, flatArtColor('#c4ad77', night))
  fillArtEllipse(ctx, { x, y, rx: LAMP.pin, ry: LAMP.pin }, flatArtColor('#f7ddb1', night))
  if (night) meadowLight(ctx, x, y, LAMP.halo, true)
}

/** Orthographic pasture shelter, built once into the zone's cached cutout. */
export function drawFarmstead(ctx: Context, variant: number, night: boolean): void {
  const index = Math.abs(Math.trunc(variant)) % PLANS.length
  const plan = PLANS[index] ?? PLANS[0]
  const random = createGroundTileRandom(index, GROUND.seed)
  ctx.save()
  yard(ctx, plan, random, night)
  roofShadow(ctx, plan.roof, night)
  paddock(ctx, plan, night)
  shelter(ctx, plan.roof, random, night)
  waterTrough(ctx, plan.trough, night)
  hayStack(ctx, plan.hay, index, night)
  plant(ctx, 'fern', night, { x: plan.roof.x, y: plan.roof.y, size: 34 })
  plant(ctx, 'daisy', night, { x: -41, y: 35, size: 24 })
  plant(ctx, 'lupine', night, { x: 42, y: 29, size: 19 })
  if (night) meadowLight(ctx, plan.roof.x + plan.roof.width * HALF, plan.roof.y + plan.roof.height, LAMP.halo, true)
  lantern(ctx, plan.lamp, night)
  ctx.restore()
}
