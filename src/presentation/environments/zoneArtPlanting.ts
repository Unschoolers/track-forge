import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/geometry/vector2'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import { fillArtPolygon, strokeArtPath } from './zoneArtGeometry'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'
import { type PlantingProfile, zonePlantingProfile } from './zonePlantingProfiles'

export type PlantingFeature = 'tree' | 'shrub' | 'flowers'
type Paint = Pick<PlantingProfile, 'leaves' | 'branch' | 'blooms'> & { readonly night: boolean; readonly random: () => number }
const ORIGIN = { x: 0, y: 0 }
const LEAF_DEPTH = .88

function polar(radius: number, angle: number): Vector2 {
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
}

function foliage(ctx: CanvasRenderingContext2D, center: Vector2, radius: number, paint: Paint): void {
  const { x, y } = center
  const { leaves, night, random } = paint
  const shade = { x: x + 1.4, y: y + 1.4, rx: radius * 1.05, ry: radius * .88 }
  const crown = { x, y, rx: radius, ry: radius * (.78 + random() * .28) }
  fillArtEllipse(ctx, shade, flatArtColor(leaves.edge, night))
  fillArtEllipse(ctx, crown, reliefFill(ctx, crown, { albedo: leaves.body, finish: 'leaf' }, night, LEAF_DEPTH))
  for (let i = 0; i < 9; i++) {
    const tip = polar(radius * (.18 + random() * .57), random() * TAU)
    const size = radius * (.055 + random() * .085)
    const color = tip.x + tip.y < 0 ? leaves.shoot : leaves.body
    fillArtEllipse(ctx, { x: x + tip.x, y: y + tip.y, rx: size, ry: size * .66 }, flatArtColor(color, night))
  }
}

function treeBed(ctx: CanvasRenderingContext2D, bed: NonNullable<PlantingProfile['bed']>, night: boolean): void {
  if (bed === 'stone') {
    fillArtEllipse(ctx, { ...ORIGIN, rx: 22, ry: 22 }, flatArtColor('#b2ac8f', night))
    fillArtEllipse(ctx, { ...ORIGIN, rx: 19, ry: 19 }, flatArtColor('#5a623c', night))
    return
  }
  ctx.fillStyle = flatArtColor(bed === 'brick' ? '#a38c70' : '#87949b', night)
  ctx.fillRect(-23, -23, 46, 46)
  ctx.fillStyle = flatArtColor(bed === 'brick' ? '#75604b' : '#3b4851', night)
  ctx.fillRect(-20, -20, 40, 40)
  for (let i = -16; i <= 16; i += 4) {
    ctx.fillStyle = flatArtColor(bed === 'brick' ? '#8d7460' : '#58666a', night)
    ctx.fillRect(i, -20, 1, 40)
  }
}

function tree(ctx: CanvasRenderingContext2D, paint: Paint, profile: PlantingProfile): void {
  if (profile.bed) treeBed(ctx, profile.bed, paint.night)
  const rounded = profile.habit === 'hedge'
  const spread = rounded ? 23 : 27
  const phase = paint.random() * TAU
  for (let i = 0; i < 8; i++) {
    const center = polar(spread * (.75 + paint.random() * .34), phase + i * TAU / 8)
    foliage(ctx, center, (rounded ? 16 : 17) + paint.random() * 7, paint)
  }
  foliage(ctx, { x: -9, y: -7 }, 25 + paint.random() * 4, paint)
  foliage(ctx, { x: 13, y: 6 }, 17 + paint.random() * 4, paint)
}

function leaflet(ctx: CanvasRenderingContext2D, origin: Vector2, angle: number, length: number, color: string): void {
  ctx.save()
  ctx.translate(origin.x, origin.y)
  ctx.rotate(angle)
  fillArtPolygon(ctx, [{ x: 0, y: 0 }, { x: length * .56, y: -length * .19 }, { x: length, y: 0 }, { x: length * .34, y: length * .21 }], color)
  ctx.restore()
}

function frond(ctx: CanvasRenderingContext2D, angle: number, length: number, paint: Paint): void {
  ctx.save()
  ctx.rotate(angle)
  const { leaves, night } = paint
  strokeArtPath(ctx, [ORIGIN, { x: length, y: -3 }], flatArtColor(paint.branch, night), 1.7)
  for (let i = 1; i <= 5; i++) {
    const reach = (6 - i) * 2.5
    const root = { x: i * length / 6, y: -i / 2 }
    leaflet(ctx, root, -.94, reach, flatArtColor(leaves.body, night))
    leaflet(ctx, root, .82, reach - 1, flatArtColor(leaves.shoot, night))
  }
  leaflet(ctx, { x: length * .71, y: -2 }, -.18, length * .31, flatArtColor(leaves.shoot, night))
  ctx.restore()
}

function scrubBranch(ctx: CanvasRenderingContext2D, angle: number, length: number, paint: Paint): void {
  ctx.save()
  ctx.rotate(angle)
  const { leaves, night } = paint
  strokeArtPath(ctx, [ORIGIN, { x: length * .58, y: -2 }, { x: length, y: -5 }], flatArtColor(paint.branch, night), 2.3)
  for (let i = 1; i <= 4; i++) {
    const root = { x: i * length / 5, y: -i }
    leaflet(ctx, root, -.68, 8 + paint.random() * 7, flatArtColor(leaves.body, night))
    leaflet(ctx, root, .91, 6 + paint.random() * 8, flatArtColor(leaves.shoot, night))
  }
  ctx.restore()
}

function shrub(ctx: CanvasRenderingContext2D, paint: Paint, habit: PlantingProfile['habit']): void {
  const phase = paint.random() * TAU
  if (habit === 'fern' || habit === 'scrub') {
    const branch = habit === 'fern' ? frond : scrubBranch
    for (let i = 0; i < 11; i++) branch(ctx, phase + i * TAU / 11, 26 + paint.random() * 15, paint)
    return
  }
  for (let i = 0; i < 7; i++) foliage(ctx, polar(10 + paint.random() * 20, phase + i * TAU / 7), 11 + paint.random() * 8, paint)
  foliage(ctx, ORIGIN, 18, paint)
}

function bloom(ctx: CanvasRenderingContext2D, stem: Vector2, size: number, paint: Paint): void {
  const { x, y } = stem
  const { night, blooms } = paint
  for (let petal = 0; petal < blooms.count; petal++) {
    const offset = polar(size * .75, petal * TAU / blooms.count)
    fillArtEllipse(ctx, { x: x + offset.x, y: y + offset.y, rx: size * .61, ry: size * .61 }, flatArtColor(blooms.petal, night))
  }
  fillArtEllipse(ctx, { x, y, rx: size * .43, ry: size * .43 }, flatArtColor(blooms.pollen, night))
}

function flowers(ctx: CanvasRenderingContext2D, paint: Paint, profile: PlantingProfile): void {
  const planted = profile.bed === 'stone'
  if (planted) {
    fillArtEllipse(ctx, { ...ORIGIN, rx: 42, ry: 34 }, flatArtColor('#a7a68b', paint.night))
    fillArtEllipse(ctx, { ...ORIGIN, rx: 38, ry: 30 }, flatArtColor('#655044', paint.night))
  }
  const phase = paint.random() * TAU
  for (let i = 0; i < 14; i++) {
    const angle = phase + i * 2.39996
    const root = polar(9 + paint.random() * 28, angle)
    const stem = { x: root.x, y: root.y * .78 }
    leaflet(ctx, stem, angle + 1, 9 + paint.random() * 8, flatArtColor(paint.leaves.body, paint.night))
    leaflet(ctx, stem, angle - 1, 7 + paint.random() * 6, flatArtColor(paint.leaves.shoot, paint.night))
    bloom(ctx, stem, 3 + paint.random() * 4, paint)
  }
}

const FORMS = {
  tree: { height: 16, width: 54, depth: 52, shadow: .74 },
  shrub: { height: 8, width: 43, depth: 38, shadow: .58 },
  flowers: { height: 4, width: 40, depth: 31, shadow: .42 },
} as const

export function drawZonePlanting(
  ctx: CanvasRenderingContext2D, item: { readonly kind: ZoneKind; readonly feature: PlantingFeature; readonly variant: number },
  night: boolean, rotation: number,
): void {
  const { feature, kind, variant } = item
  const profile = zonePlantingProfile(kind)
  const form = FORMS[feature]
  const paint = { ...profile, night, random: createGroundTileRandom(variant, profile.seed) }
  const shadow = projectSunShadow(ORIGIN, form.height)
  softArtShadow(ctx, { ...shadow, rx: form.width, ry: form.depth }, night, form.shadow)
  ctx.rotate(rotation)
  if (feature === 'tree') tree(ctx, paint, profile)
  else if (feature === 'shrub') shrub(ctx, paint, profile.habit)
  else flowers(ctx, paint, profile)
}

const ACCENT = { scale: .01, leaves: 6, radius: 20, spread: 24 }

/** Small lot and curb plantings are composed only while their containing tile is baked. */
export function drawZonePlantingAccent(
  ctx: CanvasRenderingContext2D,
  item: Vector2 & { readonly kind: ZoneKind; readonly feature: PlantingFeature; readonly variant: number; readonly size: number },
  night: boolean,
): void {
  const profile = zonePlantingProfile(item.kind)
  const { feature, x, y, variant, size } = item
  const scale = size * ACCENT.scale
  const paint = { ...profile, night, random: createGroundTileRandom(variant, profile.seed) }
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  softArtShadow(ctx, { x: 8, y: 10, rx: 47, ry: 43 }, night, .64)
  if (feature === 'flowers') flowers(ctx, paint, profile)
  else {
    const phase = paint.random() * TAU
    const radius = feature === 'tree' ? ACCENT.radius : ACCENT.radius * .76
    for (let i = 0; i < ACCENT.leaves; i++) {
      const center = polar(ACCENT.spread, phase + i * TAU / ACCENT.leaves)
      const cluster = { ...center, rx: radius, ry: radius * .83 }
      fillArtEllipse(ctx, cluster, reliefFill(ctx, cluster, { albedo: profile.leaves.body, finish: 'leaf' }, night))
    }
    const middle = { x: -5, y: -4, rx: radius * 1.2, ry: radius }
    fillArtEllipse(ctx, middle, reliefFill(ctx, middle, { albedo: profile.leaves.body, finish: 'leaf' }, night))
  }
  ctx.restore()
}
