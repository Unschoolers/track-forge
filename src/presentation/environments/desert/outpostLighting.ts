import { TAU } from '@/domain/config'
import type { Outpost } from './catalog'
import { glow } from './lights'

type Context = CanvasRenderingContext2D
type Point = Readonly<{ x: number, y: number }>
type Box = Point & Readonly<{ width: number, height: number }>
type Spill = { from: Point, to: Point, width: number }
type Marquee = { sign: Box, color: string, lamp: Point }

const LOT = { size: 100, cell: 256, center: 128 }
const SCALE = LOT.size / LOT.cell
const COLORS = {
  tungsten: '#f8a953', cream: '#fff1c4', amber: '#d37c3a', red: '#ff6755',
  aqua: '#64ecdd', moon: '#a7b5f9', steel: '#a0d4ff', runway: '#6eaeff',
  jade: '#9ef4be', hot: '#ff6844', ember: '#ffbe66',
}

const ROUTE: readonly Marquee[] = [
  { sign: { x: 75, y: 78, width: 94, height: 18 }, color: COLORS.tungsten, lamp: { x: 201, y: 161 } },
  { sign: { x: 58, y: 91, width: 90, height: 35 }, color: COLORS.ember, lamp: { x: 203, y: 175 } },
  { sign: { x: 69, y: 115, width: 84, height: 19 }, color: COLORS.cream, lamp: { x: 200, y: 189 } },
  { sign: { x: 75, y: 77, width: 97, height: 29 }, color: COLORS.steel, lamp: { x: 193, y: 117 } },
  { sign: { x: 62, y: 69, width: 124, height: 27 }, color: COLORS.aqua, lamp: { x: 199, y: 191 } },
  { sign: { x: 68, y: 87, width: 88, height: 28 }, color: '#ff628c', lamp: { x: 199, y: 178 } },
  { sign: { x: 81, y: 69, width: 94, height: 28 }, color: COLORS.cream, lamp: { x: 200, y: 146 } },
  { sign: { x: 76, y: 70, width: 103, height: 22 }, color: COLORS.red, lamp: { x: 205, y: 166 } },
]
const GHOST: readonly (readonly Point[])[] = [
  [{ x: 72, y: 154 }, { x: 184, y: 154 }],
  [{ x: 188, y: 84 }],
  [{ x: 195, y: 156 }],
  [{ x: 153, y: 142 }],
]
const AREA: readonly (readonly Point[])[] = [
  [{ x: 198, y: 179 }],
  [{ x: 69, y: 175 }, { x: 205, y: 174 }],
  [{ x: 54, y: 157 }, { x: 209, y: 150 }],
  [{ x: 197, y: 167 }],
  [{ x: 197, y: 140 }, { x: 53, y: 142 }],
  [{ x: 199, y: 167 }],
  [{ x: 57, y: 177 }, { x: 197, y: 177 }],
  [{ x: 206, y: 144 }, { x: 55, y: 160 }],
]
const CAMP: readonly { lamps: readonly Point[], fire: Point }[] = [
  { lamps: [{ x: 49, y: 129 }, { x: 205, y: 149 }], fire: { x: 202, y: 102 } },
  { lamps: [{ x: 49, y: 109 }, { x: 210, y: 151 }], fire: { x: 58, y: 184 } },
  { lamps: [{ x: 52, y: 140 }, { x: 202, y: 111 }], fire: { x: 199, y: 160 } },
  { lamps: [{ x: 50, y: 102 }, { x: 209, y: 123 }], fire: { x: 189, y: 148 } },
]
const BUS: Point = { x: 121, y: 154 }
const RADAR: Point = { x: 92, y: 108 }
const UFO: Point = { x: 108, y: 106 }
const BEAM: Spill = { from: { x: 120, y: 105 }, to: { x: 149, y: 146 }, width: 18 }
const CRASH: Point = { x: 127, y: 114 }
const GAS_PUMPS = { west: 83, east: 145 }
const GAS_CANOPY = { y: 141, spread: 21, strength: .55 }
const DINER = { frame: { x: 51, y: 73, width: 145, height: 65 }, checker: { x: 63, y: 125, size: 5, count: 25, rows: 2 } } as const
const RUNWAY = { sides: { west: 112, east: 144 }, y: 168, spacing: 7, count: 5 }
const HELIPAD = { x: 169, y: 146, radius: 32, lights: 4 }
const FLOODLIGHT = { lensOffset: 6.5, base: { forward: 22, width: 16, strength: .3 }, camp: { forward: 30, width: 23, strength: .45 } }
const FIRE = { flare: 21, strength: .68, bloom: 11, outer: 5.1, inner: 2.2, emberSize: 1.15 }
const FRAMES = 4
const FLICKER = Object.values({ first: .86, second: .53, third: .72, fourth: .96 })
const VARIANT = { gas: 0, diner: 5, bus: 2, hangar: 0, radar: 1, ufo: 4, abduction: 6, crash: 7 }
const FIXTURE = { lens: 5, housing: 2.8, core: 1.3 }
const HALF = .5
const BEAM_HOTSPOT = .51

function dot(ctx: Context, { x, y }: Point, radius: number, color: string): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, TAU)
  ctx.fill()
}

function glint(ctx: Context, { x, y }: Point, color: string, radius: number): void {
  glow(ctx, x, y, radius, color)
  dot(ctx, { x, y }, FIXTURE.core, COLORS.cream)
}

/** An angled, soft-edged footprint projected across the ground in plan view. */
function spill(ctx: Context, { from, to, width }: Spill, color: string, strength: number): void {
  const { x, y } = from
  const dx = to.x - x
  const dy = to.y - y
  ctx.save()
  ctx.globalAlpha *= strength
  ctx.translate(x + dx * BEAM_HOTSPOT, y + dy * BEAM_HOTSPOT)
  ctx.rotate(Math.atan2(dy, dx))
  ctx.scale(Math.hypot(dx, dy) * HALF, width)
  glow(ctx, 0, 0, 1, color)
  ctx.restore()
}

function fixture(ctx: Context, { x, y }: Point, color: string): void {
  const { lens, housing, core } = FIXTURE
  glow(ctx, x, y, lens, color)
  ctx.fillStyle = color
  ctx.fillRect(x - housing, y - core, housing + housing, core + core)
  ctx.fillStyle = COLORS.cream
  ctx.fillRect(x - core, y - core, core + core, core + core)
}

function outline(ctx: Context, box: Box, color: string): void {
  const { corner, blur, tube, inner } = { corner: 3, blur: 4, tube: 1.9, inner: .65 }
  ctx.save()
  ctx.shadowColor = ctx.strokeStyle = color
  ctx.shadowBlur = blur
  ctx.lineWidth = tube
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.width, box.height, corner)
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.strokeStyle = COLORS.cream
  ctx.lineWidth = inner
  ctx.stroke()
  ctx.restore()
}

function forecourt(ctx: Context): void {
  const { y, spread } = GAS_CANOPY
  for (const x of Object.values(GAS_PUMPS)) {
    spill(ctx, { from: { x, y }, to: { x, y: y + spread + spread }, width: spread }, COLORS.tungsten, GAS_CANOPY.strength)
    fixture(ctx, { x, y }, COLORS.tungsten)
  }
}

function dinerTrim(ctx: Context, color: string): void {
  outline(ctx, DINER.frame, color)
  const { x, y, size, count, rows } = DINER.checker
  ctx.fillStyle = COLORS.aqua
  for (let column = 0; column < count; column++) {
    ctx.fillRect(x + column * size, y + column % rows * size, size, size)
  }
  const curb: Spill = { from: { x: 66, y: 148 }, to: { x: 179, y: 148 }, width: 10 }
  const curbStrength = .25
  spill(ctx, curb, color, curbStrength)
}

function routeLighting(ctx: Context, variant: number, split = false): void {
  const marquee = ROUTE[variant]
  if (!marquee) return
  const { x, y } = marquee.lamp
  const wash = { across: 44, forward: 15, width: 15, strength: .27 }
  spill(ctx, { from: marquee.lamp, to: { x: x - wash.across, y: y + wash.forward }, width: wash.width },
    COLORS.tungsten, wash.strength)
  fixture(ctx, { x: x + FLOODLIGHT.lensOffset, y }, COLORS.tungsten)
  if (variant === VARIANT.gas) forecourt(ctx)
  if (!split) routeSign(ctx, variant)
}

function routeSign(ctx: Context, variant: number): void {
  const marquee = ROUTE[variant]
  if (!marquee) return
  outline(ctx, marquee.sign, marquee.color)
  if (variant === VARIANT.diner) dinerTrim(ctx, marquee.color)
}

function lantern(ctx: Context, { x, y }: Point): void {
  const half = .5
  const lantern = { pool: 18, lampWidth: 4, lampHeight: 6, capWidth: 6, capHeight: 1.4 }
  ctx.save()
  ctx.globalAlpha *= .65
  glow(ctx, x, y, lantern.pool, COLORS.amber)
  ctx.restore()
  ctx.fillStyle = '#48313a'
  ctx.fillRect(x - lantern.capWidth * half, y - lantern.lampHeight * half, lantern.capWidth, lantern.capHeight)
  ctx.fillStyle = COLORS.tungsten
  ctx.fillRect(x - lantern.lampWidth * half, y - lantern.capHeight, lantern.lampWidth, lantern.lampHeight)
}

function ghostLighting(ctx: Context, variant: number): void {
  const lanterns = GHOST[variant]
  if (!lanterns) return
  if (variant === VARIANT.bus) {
    const moonlight: Spill = { from: { x: 78, y: 138 }, to: { x: 159, y: 173 }, width: 19 }
    const moonlightStrength = .43
    spill(ctx, moonlight, COLORS.moon, moonlightStrength)
  }
  for (const lamp of lanterns) lantern(ctx, lamp)
}

function landingLights(ctx: Context): void {
  for (const x of Object.values(RUNWAY.sides)) {
    for (let row = 0; row < RUNWAY.count; row++) {
      glint(ctx, { x, y: RUNWAY.y + row * RUNWAY.spacing }, COLORS.runway, FIXTURE.lens)
    }
  }
  for (let slot = 0; slot < HELIPAD.lights; slot++) {
    const angle = slot * TAU / HELIPAD.lights
    const rim = { x: HELIPAD.x + HELIPAD.radius * Math.cos(angle), y: HELIPAD.y + HELIPAD.radius * Math.sin(angle) }
    glint(ctx, rim, COLORS.runway, FIXTURE.lens)
  }
}

function floodlights(ctx: Context, lamps: readonly Point[], wash: typeof FLOODLIGHT.base): void {
  for (const { x, y } of lamps) {
    const source = { x: x + FLOODLIGHT.lensOffset, y }
    const target = { x: LOT.center, y: y + wash.forward }
    spill(ctx, { from: source, to: target, width: wash.width }, COLORS.steel, wash.strength)
    fixture(ctx, source, COLORS.steel)
  }
}

function tractorBeam(ctx: Context): void {
  const beam = { strength: .67, lamp: 7 }
  spill(ctx, BEAM, COLORS.jade, beam.strength)
  glint(ctx, BEAM.from, COLORS.jade, beam.lamp)
}

function areaLighting(ctx: Context, variant: number): void {
  const lights = AREA[variant]
  if (!lights) return
  floodlights(ctx, lights, FLOODLIGHT.base)
  if (variant === VARIANT.hangar) landingLights(ctx)
  if (variant === VARIANT.abduction) tractorBeam(ctx)
}

function campLighting(ctx: Context, variant: number): void {
  const camp = CAMP[variant]
  if (!camp) return
  floodlights(ctx, camp.lamps, FLOODLIGHT.camp)
  ctx.save()
  ctx.globalAlpha *= FIRE.strength
  glow(ctx, camp.fire.x, camp.fire.y, FIRE.flare, COLORS.hot)
  ctx.restore()
}

const STATIC = { roadhouse: routeLighting, frontier: ghostLighting, hangar: areaLighting, paddock: campLighting }

function enterAtlasCell(ctx: Context): void {
  ctx.save()
  ctx.scale(SCALE, SCALE)
  ctx.translate(-LOT.center, -LOT.center)
  ctx.globalCompositeOperation = 'screen'
}

/** Paints fixture highlights and cast pools after the cached night lot. */
export function lightOutpost(ctx: Context, feature: Outpost, variant: number, split = false): void {
  enterAtlasCell(ctx)
  STATIC[feature](ctx, variant, split)
  ctx.restore()
}

export function lightOutpostRoof(ctx: Context, variant: number): void {
  enterAtlasCell(ctx)
  routeSign(ctx, variant)
  ctx.restore()
}

/** Keep the other lights on their sockets in the forecourt. */
export function roofFixture(feature: Outpost, variant: number): boolean {
  return feature === 'roadhouse' || (feature === 'hangar' && (variant === VARIANT.radar || variant === VARIANT.ufo ||
    variant === VARIANT.abduction || variant === VARIANT.crash))
}

function routeMotion(ctx: Context, variant: number, frame: number): void {
  const marquee = ROUTE[variant]
  if (!marquee) return
  const { x, y, width, height } = marquee.sign
  const bulbs = { margin: 5, spacing: 9, radius: 3.2 }
  for (let offset = frame * bulbs.spacing; offset < width - bulbs.margin; offset += bulbs.spacing * FRAMES) {
    glint(ctx, { x: x + offset, y: y + height }, marquee.color, bulbs.radius)
  }
}

function ghostMotion(ctx: Context, variant: number): void {
  const lamps = GHOST[variant]
  const point = lamps?.[0]
  if (!point) return
  glint(ctx, point, COLORS.amber, FIXTURE.lens)
  if (variant === VARIANT.bus) {
    const { x, y } = BUS
    ctx.globalAlpha *= .45
    const moonGlint = 10
    glow(ctx, x, y, moonGlint, COLORS.moon)
  }
}

function radarSweep(ctx: Context, frame: number): void {
  const { x, y } = RADAR
  const scan = { radius: 34, tail: .63, tip: 1.2 }
  const angle = frame * TAU / FRAMES
  const sweep = ctx.createLinearGradient(x, y, x + scan.radius * Math.cos(angle), y + scan.radius * Math.sin(angle))
  sweep.addColorStop(0, '#96e4bb25')
  sweep.addColorStop(1, '#96e4bb8f')
  ctx.fillStyle = sweep
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.arc(x, y, scan.radius, angle - scan.tail, angle)
  ctx.closePath()
  ctx.fill()
  dot(ctx, RADAR, scan.tip, COLORS.jade)
}

function saucerMotion(ctx: Context, frame: number): void {
  const rim = { radius: 27, glow: 4.5, points: 3 }
  for (let slot = 0; slot < rim.points; slot++) {
    const angle = (slot / rim.points + frame / (rim.points * FRAMES)) * TAU
    glint(ctx, { x: UFO.x + rim.radius * Math.cos(angle), y: UFO.y + rim.radius * Math.sin(angle) }, COLORS.jade, rim.glow)
  }
}

function incidentMotion(ctx: Context, variant: number, frame: number): void {
  const launcher = variant === VARIANT.abduction ? BEAM.from : CRASH
  const color = variant === VARIANT.abduction ? COLORS.jade : COLORS.hot
  const sparks = { angle: .8, radius: 5, spread: 2.5, glint: 3 }
  const dist = sparks.radius + frame * sparks.spread
  for (const direction of [-1, 1]) {
    const angle = frame * sparks.angle * direction
    glint(ctx, { x: launcher.x + dist * Math.cos(angle), y: launcher.y + dist * Math.sin(angle) }, color, sparks.glint)
  }
}

function hangarMotion(ctx: Context, variant: number, frame: number): void {
  switch (variant) {
    case VARIANT.radar: radarSweep(ctx, frame); break
    case VARIANT.ufo: saucerMotion(ctx, frame); break
    case VARIANT.abduction:
    case VARIANT.crash: incidentMotion(ctx, variant, frame); break
    default: {
      const lamp = AREA[variant]?.[0]
      if (lamp) glint(ctx, { x: lamp.x + FLOODLIGHT.lensOffset, y: lamp.y }, COLORS.runway, FIXTURE.lens)
    }
  }
}

function campMotion(ctx: Context, variant: number, frame: number): void {
  const camp = CAMP[variant]
  if (!camp) return
  const { x, y } = camp.fire
  const flick = Math.sin(frame * TAU / FRAMES)
  glow(ctx, x, y, FIRE.bloom, COLORS.hot)
  dot(ctx, { x: x + flick, y }, FIRE.outer + flick, COLORS.hot)
  dot(ctx, { x: x - flick, y: y + 1 }, FIRE.inner, COLORS.cream)
  const ember = { drift: 1.8, start: 4 }
  for (const direction of [-1, 1]) {
    dot(ctx, { x: x + direction * (ember.start + frame * ember.drift), y: y - frame * ember.drift },
      FIRE.emberSize, COLORS.ember)
  }
}

const MOTION = { roadhouse: routeMotion, frontier: ghostMotion, hangar: hangarMotion, paddock: campMotion }

// Fit only the lit fixture, using the same anchor for all four poses.
// Centers are in the offline 256px cell, spans in normalized lot units.
const MOTION_SPAN = { sign: 54, radar: 32, glint: 13, bus: 42, fire: 16 }
function focus({ x, y }: Point, span: number) {
  return { x: (x - LOT.center) * SCALE, y: (y - LOT.center) * SCALE, span }
}

function hangarFocus(variant: number) {
  switch (variant) {
    case VARIANT.radar: return focus(RADAR, MOTION_SPAN.radar)
    case VARIANT.ufo: return focus(UFO, MOTION_SPAN.radar)
    case VARIANT.abduction: return focus(BEAM.from, MOTION_SPAN.fire)
    case VARIANT.crash: return focus(CRASH, MOTION_SPAN.fire)
    default: {
      const point = AREA[variant]?.[0]
      if (!point) throw new Error('Missing hangar fixture')
      return focus({ x: point.x + FLOODLIGHT.lensOffset, y: point.y }, MOTION_SPAN.glint)
    }
  }
}

export function outpostFocus(feature: Outpost, variant: number) {
  if (feature === 'hangar') return hangarFocus(variant)
  if (feature === 'roadhouse') {
    const sign = ROUTE[variant]?.sign
    if (sign) return focus({ x: sign.x + sign.width * HALF, y: sign.y + sign.height }, MOTION_SPAN.sign)
  }
  if (feature === 'frontier') {
    const point = GHOST[variant]?.[0]
    if (point && variant === VARIANT.bus) return focus({ x: (point.x + BUS.x) * HALF, y: BUS.y }, MOTION_SPAN.bus)
    if (point) return focus(point, MOTION_SPAN.glint)
  }
  const camp = CAMP[variant]
  if (feature === 'paddock' && camp) return focus(camp.fire, MOTION_SPAN.fire)
  throw new Error('Missing desert fixture')
}

/** One transparent frame per variant for the shared four-frame animation atlas. */
export function outpostMotion(ctx: Context, feature: Outpost, variant: number, frame: number): void {
  enterAtlasCell(ctx)
  const phase = frame % FRAMES
  ctx.globalAlpha *= FLICKER[phase] ?? 1
  MOTION[feature](ctx, variant, phase)
  ctx.restore()
}
