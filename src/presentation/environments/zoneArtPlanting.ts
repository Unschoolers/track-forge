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
const FOLIAGE = {
  reliefDepth: .88,
  shade: { offset: 1.4, width: 1.05, depth: .88 },
  crown: { depth: .78, jitter: .28 },
  specks: { count: 9, reach: .18, spread: .57, size: .055, variation: .085, depth: .66 },
}

function polar(radius: number, angle: number): Vector2 {
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
}

function foliage(ctx: CanvasRenderingContext2D, center: Vector2, radius: number, paint: Paint): void {
  const { x, y } = center
  const { leaves, night, random } = paint
  const { shade, crown, specks, reliefDepth } = FOLIAGE
  const silhouette = { x: x + shade.offset, y: y + shade.offset, rx: radius * shade.width, ry: radius * shade.depth }
  const canopy = { x, y, rx: radius, ry: radius * (crown.depth + random() * crown.jitter) }
  fillArtEllipse(ctx, silhouette, flatArtColor(leaves.edge, night))
  fillArtEllipse(ctx, canopy, reliefFill(ctx, canopy, { albedo: leaves.body, finish: 'leaf' }, night, reliefDepth))
  for (let i = 0; i < specks.count; i++) {
    const tip = polar(radius * (specks.reach + random() * specks.spread), random() * TAU)
    const size = radius * (specks.size + random() * specks.variation)
    const color = tip.x + tip.y < 0 ? leaves.shoot : leaves.body
    fillArtEllipse(ctx, { x: x + tip.x, y: y + tip.y, rx: size, ry: size * specks.depth }, flatArtColor(color, night))
  }
}

const TREE_PIT = {
  rim: { edge: -23, size: 46 }, fill: { edge: -20, size: 40 }, grate: { reach: 16, step: 4, width: 1 },
}

function treeBed(ctx: CanvasRenderingContext2D, bed: NonNullable<PlantingProfile['bed']>, night: boolean): void {
  if (bed === 'stone') {
    fillArtEllipse(ctx, { ...ORIGIN, rx: 22, ry: 22 }, flatArtColor('#b2ac8f', night))
    fillArtEllipse(ctx, { ...ORIGIN, rx: 19, ry: 19 }, flatArtColor('#5a623c', night))
    return
  }
  const { rim, fill, grate } = TREE_PIT
  ctx.fillStyle = flatArtColor(bed === 'brick' ? '#a38c70' : '#87949b', night)
  ctx.fillRect(rim.edge, rim.edge, rim.size, rim.size)
  ctx.fillStyle = flatArtColor(bed === 'brick' ? '#75604b' : '#3b4851', night)
  ctx.fillRect(fill.edge, fill.edge, fill.size, fill.size)
  for (let i = -grate.reach; i <= grate.reach; i += grate.step) {
    ctx.fillStyle = flatArtColor(bed === 'brick' ? '#8d7460' : '#58666a', night)
    ctx.fillRect(i, fill.edge, grate.width, fill.size)
  }
}

const TREE_CROWN = {
  clusters: 8, reach: .75, spreadJitter: .34, radiusJitter: 7,
  compact: { spread: 23, radius: 16 }, broad: { spread: 27, radius: 17 },
  core: { x: -9, y: -7, radius: 25 }, shoulder: { x: 13, y: 6, radius: 17 }, coreJitter: 4,
}

function tree(ctx: CanvasRenderingContext2D, paint: Paint, profile: PlantingProfile): void {
  if (profile.bed) treeBed(ctx, profile.bed, paint.night)
  const { clusters, reach, spreadJitter, radiusJitter, compact, broad, core, shoulder, coreJitter } = TREE_CROWN
  const { spread, radius } = profile.habit === 'hedge' ? compact : broad
  const phase = paint.random() * TAU
  for (let i = 0; i < clusters; i++) {
    const center = polar(spread * (reach + paint.random() * spreadJitter), phase + i * TAU / clusters)
    foliage(ctx, center, radius + paint.random() * radiusJitter, paint)
  }
  foliage(ctx, core, core.radius + paint.random() * coreJitter, paint)
  foliage(ctx, shoulder, shoulder.radius + paint.random() * coreJitter, paint)
}

const LEAFLET_EDGE = { upper: { along: .56, across: .19 }, lower: { along: .34, across: .21 } }

function leaflet(ctx: CanvasRenderingContext2D, origin: Vector2, angle: number, length: number, color: string): void {
  ctx.save()
  ctx.translate(origin.x, origin.y)
  ctx.rotate(angle)
  const { upper, lower } = LEAFLET_EDGE
  fillArtPolygon(ctx, [ORIGIN, { x: length * upper.along, y: -length * upper.across },
    { x: length, y: 0 }, { x: length * lower.along, y: length * lower.across }], color)
  ctx.restore()
}

const FERN = {
  stem: { endY: -3, width: 1.7 }, ranks: 5, rankSpacing: 6, reachPerRank: 2.5, sweep: 2,
  upperAngle: -.94, lowerAngle: .82, lowerTrim: 1,
  tip: { along: .71, y: -2, angle: -.18, reach: .31 },
}

function frond(ctx: CanvasRenderingContext2D, angle: number, length: number, paint: Paint): void {
  ctx.save()
  ctx.rotate(angle)
  const { leaves, night } = paint
  const { stem, ranks, rankSpacing, reachPerRank, sweep, upperAngle, lowerAngle, lowerTrim, tip } = FERN
  strokeArtPath(ctx, [ORIGIN, { x: length, y: stem.endY }], flatArtColor(paint.branch, night), stem.width)
  for (let i = 1; i <= ranks; i++) {
    const reach = (rankSpacing - i) * reachPerRank
    const root = { x: i * length / rankSpacing, y: -i / sweep }
    leaflet(ctx, root, upperAngle, reach, flatArtColor(leaves.body, night))
    leaflet(ctx, root, lowerAngle, reach - lowerTrim, flatArtColor(leaves.shoot, night))
  }
  leaflet(ctx, { x: length * tip.along, y: tip.y }, tip.angle, length * tip.reach, flatArtColor(leaves.shoot, night))
  ctx.restore()
}

const SCRUB = {
  stem: { bend: .58, bendY: -2, endY: -5, width: 2.3 }, ranks: 4, rankSpacing: 5,
  upper: { angle: -.68, reach: 8, variation: 7 }, lower: { angle: .91, reach: 6, variation: 8 },
}

function scrubBranch(ctx: CanvasRenderingContext2D, angle: number, length: number, paint: Paint): void {
  ctx.save()
  ctx.rotate(angle)
  const { leaves, night } = paint
  const { stem, ranks, rankSpacing, upper, lower } = SCRUB
  strokeArtPath(ctx, [ORIGIN, { x: length * stem.bend, y: stem.bendY }, { x: length, y: stem.endY }], flatArtColor(paint.branch, night), stem.width)
  for (let i = 1; i <= ranks; i++) {
    const root = { x: i * length / rankSpacing, y: -i }
    leaflet(ctx, root, upper.angle, upper.reach + paint.random() * upper.variation, flatArtColor(leaves.body, night))
    leaflet(ctx, root, lower.angle, lower.reach + paint.random() * lower.variation, flatArtColor(leaves.shoot, night))
  }
  ctx.restore()
}

const SHRUB = {
  branches: { count: 11, reach: 26, variation: 15 },
  clusters: { count: 7, inner: 10, spread: 20, radius: 11, variation: 8 }, centerRadius: 18,
}

function shrub(ctx: CanvasRenderingContext2D, paint: Paint, habit: PlantingProfile['habit']): void {
  const phase = paint.random() * TAU
  const { branches, clusters, centerRadius } = SHRUB
  if (habit === 'fern' || habit === 'scrub') {
    const branch = habit === 'fern' ? frond : scrubBranch
    for (let i = 0; i < branches.count; i++) branch(ctx, phase + i * TAU / branches.count, branches.reach + paint.random() * branches.variation, paint)
    return
  }
  for (let i = 0; i < clusters.count; i++) {
    const center = polar(clusters.inner + paint.random() * clusters.spread, phase + i * TAU / clusters.count)
    foliage(ctx, center, clusters.radius + paint.random() * clusters.variation, paint)
  }
  foliage(ctx, ORIGIN, centerRadius, paint)
}

const BLOOM = { petalReach: .75, petalRadius: .61, pollenRadius: .43 }

function bloom(ctx: CanvasRenderingContext2D, stem: Vector2, size: number, paint: Paint): void {
  const { x, y } = stem
  const { night, blooms } = paint
  for (let petal = 0; petal < blooms.count; petal++) {
    const offset = polar(size * BLOOM.petalReach, petal * TAU / blooms.count)
    fillArtEllipse(ctx, { x: x + offset.x, y: y + offset.y, rx: size * BLOOM.petalRadius, ry: size * BLOOM.petalRadius }, flatArtColor(blooms.petal, night))
  }
  fillArtEllipse(ctx, { x, y, rx: size * BLOOM.pollenRadius, ry: size * BLOOM.pollenRadius }, flatArtColor(blooms.pollen, night))
}

const FLOWER_PATCH = {
  count: 14, spiralStep: 2.39996, inner: 9, spread: 28, depth: .78,
  foliage: { primary: { reach: 9, variation: 8 }, secondary: { reach: 7, variation: 6 } },
  blooms: { radius: 3, variation: 4 },
}

function flowers(ctx: CanvasRenderingContext2D, paint: Paint, profile: PlantingProfile): void {
  const planted = profile.bed === 'stone'
  if (planted) {
    fillArtEllipse(ctx, { ...ORIGIN, rx: 42, ry: 34 }, flatArtColor('#a7a68b', paint.night))
    fillArtEllipse(ctx, { ...ORIGIN, rx: 38, ry: 30 }, flatArtColor('#655044', paint.night))
  }
  const phase = paint.random() * TAU
  const { count, spiralStep, inner, spread, depth, foliage, blooms } = FLOWER_PATCH
  for (let i = 0; i < count; i++) {
    const angle = phase + i * spiralStep
    const root = polar(inner + paint.random() * spread, angle)
    const stem = { x: root.x, y: root.y * depth }
    leaflet(ctx, stem, angle + 1, foliage.primary.reach + paint.random() * foliage.primary.variation, flatArtColor(paint.leaves.body, paint.night))
    leaflet(ctx, stem, angle - 1, foliage.secondary.reach + paint.random() * foliage.secondary.variation, flatArtColor(paint.leaves.shoot, paint.night))
    bloom(ctx, stem, blooms.radius + paint.random() * blooms.variation, paint)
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

const ACCENT = {
  scale: .01, leaves: 6, radius: 20, spread: 24, shrubRadius: .76, leafDepth: .83,
  crown: { x: -5, y: -4, width: 1.2 }, shadow: { form: { x: 8, y: 10, rx: 47, ry: 43 }, alpha: .64 },
}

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
  softArtShadow(ctx, ACCENT.shadow.form, night, ACCENT.shadow.alpha)
  if (feature === 'flowers') flowers(ctx, paint, profile)
  else {
    const phase = paint.random() * TAU
    const radius = feature === 'tree' ? ACCENT.radius : ACCENT.radius * ACCENT.shrubRadius
    for (let i = 0; i < ACCENT.leaves; i++) {
      const center = polar(ACCENT.spread, phase + i * TAU / ACCENT.leaves)
      const cluster = { ...center, rx: radius, ry: radius * ACCENT.leafDepth }
      fillArtEllipse(ctx, cluster, reliefFill(ctx, cluster, { albedo: profile.leaves.body, finish: 'leaf' }, night))
    }
    const middle = { x: ACCENT.crown.x, y: ACCENT.crown.y, rx: radius * ACCENT.crown.width, ry: radius }
    fillArtEllipse(ctx, middle, reliefFill(ctx, middle, { albedo: profile.leaves.body, finish: 'leaf' }, night))
  }
  ctx.restore()
}
