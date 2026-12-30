import { TAU } from '@/domain/config'
import { createGroundTileRandom } from '../groundTexture'
import { raisedCutout } from '../raisedCutout'

interface Point { readonly x: number; readonly y: number }
interface GroundPatch extends Point { readonly rx: number; readonly ry: number; readonly angle: number }
interface Exposure { readonly near: string; readonly mid: string; readonly far: string }
type Context = CanvasRenderingContext2D
type Habitat = 'mesa' | 'palm'

const ART_BOUNDS = { origin: -64, size: 128 }
const UNIT_PATCH = { origin: -1, size: 2 }
const HALF = .5
const EARTH_FADE = .48
const EARTH_MID_ALPHA = .43
const MESA = {
  seed: 0x618d4, width: 88, height: 80, x: -2, y: -4, skew: .52,
  scree: { count: 41, reach: 42, inner: .48, long: 2.8, small: .42, opacity: .2, breadth: .61 },
  strata: { shift: 3.4, expansion: .035, benchHeight: 2.4, capHeight: 4.5 },
  cleft: { width: .89, lip: .44, offset: .81, drift: 10, twist: .28 },
  bench: { x: 7, y: 11, width: 88, height: 58 },
  spurs: [{ x: -34, y: 12, width: 31, height: 25 }, { x: 30, y: 26, width: 25, height: 18 }],
}
const OASIS = {
  seed: 0xc81ea, lightSeed: 0x20176, width: 59, height: 59, x: 1, y: -3, skew: .65,
  young: { x: -22, y: 11, width: 28, height: 25, heightAboveGround: 4 },
  sapling: { x: 18, y: 12, width: 30, height: 27, heightAboveGround: 5.5 },
  mainHeight: 11,
  newGrowth: { x: -1, y: -4, width: 27, height: 28, turn: -.41, heightAboveGround: 2.6 },
  understory: { groups: 5, blades: 6, spread: .21, near: 14, range: 11, reach: 7, width: 1.55, bed: 3.9 },
  bloom: { count: 7, near: 23, range: 6, size: 1.24 },
  glint: { count: 7, near: 10, range: 24, halfWidth: 1.9, line: .59 },
  firefly: { countLimit: 4, reach: 33, near: 12, glow: 3.05, dot: .73, sweep: 2.56 },
}
const MESA_GROUND = [
  { x: -18, y: 5, rx: 43, ry: 31, angle: -.49 },
  { x: 21, y: 7, rx: 41, ry: 26, angle: -.57 },
  { x: -1, y: 21, rx: 46, ry: 23, angle: .06 },
] as const
const OASIS_GROUND = [
  { x: -18, y: 1, rx: 42, ry: 27, angle: -.61 },
  { x: 19, y: 5, rx: 44, ry: 22, angle: .32 },
  { x: 6, y: -15, rx: 31, ry: 27, angle: -.39 },
  { x: -3, y: 22, rx: 31, ry: 22, angle: -.74 },
] as const
const OASIS_EDGE = [
  { x: 19, y: 11, rx: 28, ry: 13, angle: .62 },
  { x: -20, y: -8, rx: 26, ry: 13, angle: -.46 },
] as const

const MESA_LONG_CLEFT = [
  { x: -28, y: -9 }, { x: -17, y: -6 }, { x: -13, y: -2 }, { x: -4, y: -4 },
  { x: 1, y: 0 }, { x: 11, y: -3 }, { x: 15, y: -10 }, { x: 27, y: -11 },
] as const
const MESA_FRACTURES = [
  [MESA_LONG_CLEFT],
  [[{ x: -24, y: -13 }, { x: -21, y: -4 }, { x: -13, y: 3 }, { x: -15, y: 12 }]],
  [[{ x: -7, y: 7 }, { x: 2, y: 3 }, { x: 9, y: 5 }, { x: 15, y: 12 }],
    [{ x: 8, y: -15 }, { x: 12, y: -11 }, { x: 11, y: -7 }, { x: 19, y: -4 }]],
  [[{ x: -26, y: 13 }, { x: -15, y: 10 }, { x: -12, y: 5 }, { x: 0, y: 1 }, { x: 6, y: -8 }]],
] as const
const STONE = {
  day: {
    shade: { near: 'rgba(251,172,99,.14)', mid: 'rgba(133,64,44,.04)', far: 'rgba(56,22,26,.3)' },
    soil: '136, 60, 32', opacity: .41, scarp: ['#712c157f', '#99502c80', '#cf633655'],
    seam: 'rgba(63,29,20,.44)', rim: 'rgba(239,170,112,.44)',
    grit: ['#b9784c', '#d49664', '#a2603f', '#f0bc83', '#ad7e66'],
  },
  night: {
    shade: { near: 'rgba(72,41,55,.37)', mid: 'rgba(41,25,51,.57)', far: 'rgba(16,14,35,.84)' },
    soil: '45, 22, 36', opacity: .52, scarp: ['#281323bf', '#472434a4', '#713c4b8a'],
    seam: 'rgba(21,12,24,.54)', rim: 'rgba(227,147,104,.43)',
    grit: ['#774957', '#9e6d65', '#573c52', '#b98869', '#76596a'],
  },
} as const
const FOLIAGE = {
  day: {
    shade: { near: 'rgba(177,214,96,.11)', mid: 'rgba(30,69,23,.07)', far: 'rgba(13,49,35,.31)' },
    soil: '40, 89, 60', opacity: .48, moss: '108, 118, 42', bed: 'rgba(33,71,48,.53)',
    leaf: ['#456a35', '#627b3a', '#89954b', '#567f46'], bloom: ['#ecd6a0', '#e9b586', '#c69186'],
  },
  night: {
    shade: { near: 'rgba(11,63,62,.36)', mid: 'rgba(13,41,51,.57)', far: 'rgba(8,17,39,.79)' },
    soil: '13, 59, 56', opacity: .54, moss: '36, 105, 82', bed: 'rgba(9,37,44,.65)',
    leaf: ['#204b4a', '#245b4f', '#398372', '#31675f'], bloom: ['#a1aa8b', '#a29481', '#8b708c'],
  },
} as const

type StonePalette = typeof STONE[keyof typeof STONE]
type FoliagePalette = typeof FOLIAGE[keyof typeof FOLIAGE]

function pointAt(angle: number, radius: number): Point {
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
}

function drawCutout(ctx: Context, image: HTMLCanvasElement, art: Point & { width: number; height: number }): void {
  ctx.drawImage(image, art.x - art.width * HALF, art.y - art.height * HALF, art.width, art.height)
}

function exposeCutout(ctx: Context, shade: Exposure): void {
  const { origin, size } = ART_BOUNDS
  const grade = ctx.createLinearGradient(origin, origin, -origin, -origin)
  grade.addColorStop(0, shade.near)
  grade.addColorStop(HALF, shade.mid)
  grade.addColorStop(1, shade.far)
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = grade
  ctx.fillRect(origin, origin, size, size)
}

function groundPatch(ctx: Context, patch: GroundPatch, soil: string, alpha: number): void {
  ctx.save()
  ctx.translate(patch.x, patch.y)
  ctx.rotate(patch.angle)
  ctx.scale(patch.rx, patch.ry)
  const tint = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  tint.addColorStop(0, `rgba(${soil}, ${alpha})`)
  tint.addColorStop(EARTH_FADE, `rgba(${soil}, ${alpha * EARTH_MID_ALPHA})`)
  tint.addColorStop(1, `rgba(${soil}, 0)`)
  ctx.fillStyle = tint
  ctx.fillRect(UNIT_PATCH.origin, UNIT_PATCH.origin, UNIT_PATCH.size, UNIT_PATCH.size)
  ctx.restore()
}

function ridgePath(ctx: Context, points: readonly [Point, ...Point[]]): void {
  const [start, ...rest] = points
  ctx.beginPath()
  ctx.moveTo(start.x, start.y)
  for (const { x, y } of rest) ctx.lineTo(x, y)
}

function cutCleft(ctx: Context, points: readonly [Point, ...Point[]], palette: StonePalette): void {
  const { lip, width, offset } = MESA.cleft
  ctx.save()
  ctx.translate(0, offset)
  ridgePath(ctx, points)
  ctx.strokeStyle = palette.rim
  ctx.lineWidth = lip
  ctx.stroke()
  ctx.restore()
  ridgePath(ctx, points)
  ctx.strokeStyle = palette.seam
  ctx.lineWidth = width
  ctx.stroke()
}

function mesaFractures(ctx: Context, random: () => number, palette: StonePalette, draw: boolean): void {
  const { drift, twist } = MESA.cleft
  const paths = MESA_FRACTURES[Math.floor(random() * MESA_FRACTURES.length)] ?? MESA_FRACTURES[0]
  const x = (random() - HALF) * drift, y = (random() - HALF) * drift
  const rotation = (random() - HALF) * twist
  if (!draw) return
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  for (const path of paths) cutCleft(ctx, path, palette)
  ctx.restore()
}

// Project the authored silhouette down through three sandstone shelves.
// Tint only opaque pixels so irregular ledges meet the sand without seams.
function mesaStrata(ctx: Context, image: HTMLCanvasElement, palette: StonePalette): void {
  const { shift, expansion } = MESA.strata
  const { origin, size } = ART_BOUNDS
  for (const [index, color] of palette.scarp.entries()) {
    const level = palette.scarp.length - index
    const scale = 1 + level * expansion
    ctx.save()
    ctx.translate(shift * level * HALF, shift * level)
    ctx.scale(scale, scale)
    drawCutout(ctx, image, MESA)
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = color
    ctx.fillRect(origin, origin, size, size)
    ctx.restore()
  }
}

function mesaScree(ctx: Context, random: () => number, palette: StonePalette): void {
  const { count, reach, inner, long, small, opacity, breadth } = MESA.scree
  for (let index = 0; index < count; index++) {
    const angle = TAU * random()
    const { x, y } = pointAt(angle, reach * (inner + (1 - inner) * random()))
    const size = small + long * random() * random()
    ctx.globalAlpha = opacity + random() * HALF
    ctx.fillStyle = palette.grit[index % palette.grit.length] ?? palette.grit[0]
    ctx.beginPath()
    ctx.ellipse(x, y, size, size * breadth, angle, 0, TAU)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

type Layer = 'full' | 'base' | 'top'

function mesa(ctx: Context, image: HTMLCanvasElement, random: () => number, night: boolean, layer: Layer): void {
  const palette = night ? STONE.night : STONE.day
  ctx.rotate((random() - HALF) * MESA.skew)
  if (layer !== 'top') {
    for (const spur of MESA.spurs) drawCutout(ctx, image, spur)
    mesaStrata(ctx, image, palette)
    raisedCutout(ctx, MESA.strata.benchHeight, night, () => drawCutout(ctx, image, MESA.bench))
  }
  if (layer !== 'base') raisedCutout(ctx, MESA.strata.capHeight, night, () => drawCutout(ctx, image, MESA))
  exposeCutout(ctx, palette.shade)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  mesaFractures(ctx, random, palette, layer !== 'base')
  if (layer === 'top') return
  ctx.globalCompositeOperation = 'destination-over'
  mesaScree(ctx, random, palette)
  for (const patch of MESA_GROUND) groundPatch(ctx, patch, palette.soil, palette.opacity)
}

function tuftBlade(ctx: Context, angle: number, reach: number, color: string): void {
  const tip = pointAt(angle, reach)
  const bend = pointAt(angle - OASIS.understory.spread, reach * HALF)
  const ridge = pointAt(angle + OASIS.understory.spread, reach * HALF)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(bend.x, bend.y, tip.x, tip.y)
  ctx.quadraticCurveTo(ridge.x, ridge.y + OASIS.understory.width, 0, 0)
  ctx.fill()
}

function oasisTufts(ctx: Context, random: () => number, palette: FoliagePalette): void {
  const { groups, blades, near, range, reach, bed } = OASIS.understory
  const sweep = random() * TAU
  for (let group = 0; group < groups; group++) {
    const angle = sweep + group * TAU / groups
    const { x, y } = pointAt(angle, near + random() * range)
    ctx.save()
    ctx.translate(x, y)
    for (let blade = 0; blade < blades; blade++) {
      const color = palette.leaf[blade % palette.leaf.length] ?? palette.leaf[0]
      tuftBlade(ctx, angle + blade * TAU / blades, reach * (HALF + random() * HALF), color)
    }
    ctx.fillStyle = palette.bed
    ctx.beginPath()
    ctx.ellipse(0, 0, bed, bed * HALF, angle, 0, TAU)
    ctx.fill()
    ctx.restore()
  }
}

function oasisBlooms(ctx: Context, random: () => number, palette: FoliagePalette): void {
  const { count, near, range, size } = OASIS.bloom
  for (let index = 0; index < count; index++) {
    const angle = random() * TAU
    const { x, y } = pointAt(angle, near + range * random())
    ctx.fillStyle = palette.bloom[index % palette.bloom.length] ?? palette.bloom[0]
    ctx.beginPath()
    ctx.ellipse(x, y, size, size * HALF, angle, 0, TAU)
    ctx.fill()
  }
}

function oasisMoonlight(ctx: Context, random: () => number): void {
  const { count, near, range, halfWidth, line } = OASIS.glint
  ctx.strokeStyle = 'rgba(96,209,185,.39)'
  ctx.lineWidth = line
  ctx.beginPath()
  for (let index = 0; index < count; index++) {
    const { x, y } = pointAt(random() * TAU, near + range * random())
    const taper = halfWidth * (HALF + random() * HALF)
    ctx.moveTo(x - taper, y + taper * HALF)
    ctx.lineTo(x + taper, y - taper * HALF)
  }
  ctx.stroke()
}

function oasisFireflies(ctx: Context, random: () => number): void {
  const { countLimit, reach, near, glow, dot, sweep } = OASIS.firefly
  const count = Math.floor(random() * countLimit)
  const pocket = random() * TAU
  for (let index = 0; index < count; index++) {
    const { x, y } = pointAt(pocket + (random() - HALF) * sweep, near + (reach - near) * random())
    const size = dot * (HALF + random() * HALF)
    const aura = ctx.createRadialGradient(x, y, 0, x, y, glow)
    aura.addColorStop(0, 'rgba(172,239,143,.47)')
    aura.addColorStop(1, 'rgba(72,198,140,0)')
    ctx.fillStyle = aura
    ctx.fillRect(x - glow, y - glow, glow + glow, glow + glow)
    ctx.fillStyle = '#dff6b6'
    ctx.beginPath()
    ctx.arc(x, y, size, 0, TAU)
    ctx.fill()
  }
}

function palmCrowns(ctx: Context, image: HTMLCanvasElement, night: boolean, layer: Layer): void {
  if (layer !== 'top') {
    for (const palm of [OASIS.young, OASIS.sapling]) {
      raisedCutout(ctx, palm.heightAboveGround, night, () => drawCutout(ctx, image, palm))
    }
  }
  if (layer === 'base') return
  raisedCutout(ctx, OASIS.mainHeight, night, () => drawCutout(ctx, image, OASIS))
  ctx.save()
  ctx.rotate(OASIS.newGrowth.turn)
  raisedCutout(ctx, OASIS.newGrowth.heightAboveGround, night, () => drawCutout(ctx, image, OASIS.newGrowth))
  ctx.restore()
}

function oasis(ctx: Context, image: HTMLCanvasElement, variant: number, night: boolean, layer: Layer): void {
  const random = createGroundTileRandom(variant, OASIS.seed)
  const moonlight = night && layer !== 'base' ? createGroundTileRandom(variant, OASIS.lightSeed) : undefined
  const palette = night ? FOLIAGE.night : FOLIAGE.day
  ctx.rotate((random() - HALF) * OASIS.skew)
  palmCrowns(ctx, image, night, layer)
  exposeCutout(ctx, palette.shade)
  if (moonlight) oasisMoonlight(ctx, moonlight)
  if (layer !== 'top') {
    ctx.globalCompositeOperation = 'destination-over'
    oasisBlooms(ctx, random, palette)
    oasisTufts(ctx, random, palette)
    for (const patch of OASIS_EDGE) groundPatch(ctx, patch, palette.moss, palette.opacity)
    for (const patch of OASIS_GROUND) groundPatch(ctx, patch, palette.soil, palette.opacity)
  }
  if (!moonlight) return
  ctx.globalCompositeOperation = 'source-over'
  oasisFireflies(ctx, moonlight)
}

export function habitatShape(feature: Habitat, variant: number) {
  const { seed, skew, x, y, width, height } = feature === 'mesa' ? MESA : OASIS
  const turn = (createGroundTileRandom(variant, seed)() - HALF) * skew
  return { x, y, width, height, turn }
}

/** Both independent layers start with the same seeded rotation as the still. */
export function desertHabitat(
  ctx: Context, feature: Habitat, variant: number, night: boolean,
  { image, layer }: { image: HTMLCanvasElement; layer: Layer },
): void {
  ctx.save()
  if (feature === 'mesa') mesa(ctx, image, createGroundTileRandom(variant, MESA.seed), night, layer)
  else oasis(ctx, image, variant, night, layer)
  ctx.restore()
}
