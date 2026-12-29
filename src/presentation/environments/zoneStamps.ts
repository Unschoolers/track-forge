import { isRoomLandmark } from './kidsRoom/landmarks'
import { isDesertFeature } from './desert/catalog'
import { plantStreetTree } from './districtLots'
import { BOOM, drawHarborCrane } from './harborCrane'
import { CURB_ACCESS } from './zoneItem'
import { drawBlockGround } from './blockGround'
import { TAU } from '@/domain/config'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { SCENERY_VARIANTS, type SceneryVariant } from '@/domain/track/sceneryTransform'
import { projectSunShadow, WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import { createArtCanvas } from './meadowBitmapArt'
import { bedroomZoneBitmap, getSceneryBitmap, isBedroomZoneFeature, isManualBedroomProp, propSpriteKind, treeSpriteKind } from './sceneryBitmapArt'
import { sceneryShadowCenter } from './sceneryGroundEffects'
import { drawRushBed, meadowLight } from './meadow/planting'
import { drawZoneArt } from './zoneArt'
import type { KidsZoneFeature, ZoneFeature, ZoneItem } from './zoneItem'
import { zoneDefinition } from './zones'
import { isKidsZoneFeature } from './zones/layouts'

/** Leave room for the tall tree's cast shadow outside the foliage. */
export const ZONE_STAMP_SCALE = 1.5
const ANGLE_STEPS = 16
const ROTATION_STEP = TAU / ANGLE_STEPS
const TOY_ANGLE_STEPS = 8
const TOY_ROTATION_STEP = TAU / TOY_ANGLE_STEPS
const STAMP = { size: 150, half: 75, subject: 100, center: 50, small: 144, large: 192, canopy: 288 }
const PREVIEW = { size: 80, offset: -20, width: 120 }
const HALF = 0.5
const CANOPY_SHADE = { core: 8, edge: 72, falloff: .62, depth: 1.15 }
const TINT = { x: 30, y: 42, midpoint: .55, reach: 110 }
const CACHE_BYTES = 10_485_760 // 10 MiB
const PIXEL_BYTES = 4
const stamps = new Map<string, HTMLCanvasElement>()
let cachedBytes = 0

const BEDROOM_RELIEF = {
  'kids-sock': .065, 'kids-bricks': .14, 'kids-yarn': .11, 'kids-pillow': .075,
  'kids-teddy': .16, 'kids-dinosaur': .15, 'kids-blocks': .14,
}
const STAMP_ORIGIN = { x: 0, y: 0 }

const ART = {
  shrub: 'grass-shrub', boulder: 'grass-boulder', log: 'grass-log', flowers: 'grass-wildflowers',
} as const
/** The actual source binding, not the zone feature's display name. The authoring
 * audit uses this to catch even renamed features that still draw manual art. */
export function manualArtworkForZoneFeature(feature: ZoneFeature): SceneryPropKind | 'tree' | undefined {
  if (feature === 'tree') return feature
  if (isBakedProp(feature)) return ART[feature]
  if (!isKidsZoneFeature(feature)) return undefined
  if (!isBedroomZoneFeature(feature)) return feature
  return isManualBedroomProp(feature) ? feature : undefined
}

function isBakedProp(feature: ZoneFeature): feature is keyof typeof ART {
  return Object.hasOwn(ART, feature)
}

const HEIGHT = {
  tree: 24, shrub: 10, flowers: 5, boulder: 14, log: 6,
}
type BakedFeature = keyof typeof HEIGHT
type Stamp = Pick<ZoneItem, 'kind' | 'feature' | 'variant' | 'angle' | 'finish' | 'rally'>

function drawFoliageShade(ctx: CanvasRenderingContext2D, dark: boolean): void {
  const { core, edge, falloff } = CANOPY_SHADE
  const shade = ctx.createRadialGradient(0, 0, core, 0, 0, edge)
  shade.addColorStop(0, dark ? 'rgba(0,20,27,.94)' : 'rgba(23,41,6,.75)')
  shade.addColorStop(falloff, dark ? 'rgba(2,33,34,.69)' : 'rgba(21,47,12,.34)')
  shade.addColorStop(1, 'rgba(5,28,24,0)')
  ctx.fillStyle = shade
  ctx.fillRect(-edge, -edge, edge + edge, edge + edge)
}

const SCREE = {
  count: 52, seed: 0x7a51, inner: 36, spread: 31, scale: 1.8, rim: 0.55, depth: 0.68,
  day: ['#312818', '#928368', '#b7a88b'], night: ['#05111e', '#324443', '#4d5d5d'],
} as const

/** The contact patch and small fragments soften the cutout where rock meets grass. */
function drawScree(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, SCREE.seed)
  const palette = night ? SCREE.night : SCREE.day
  const dust = ctx.createRadialGradient(0, 0, SCREE.inner, 0, 0, SCREE.inner + SCREE.spread)
  dust.addColorStop(0, night ? 'rgba(8,17,28,.8)' : 'rgba(48,40,23,.83)')
  dust.addColorStop(1, 'rgba(80,59,35,0)')
  ctx.save()
  for (let index = 0; index < SCREE.count; index++) {
    const angle = random() * TAU
    const radius = SCREE.inner + SCREE.spread * random()
    const size = SCREE.rim + random() * random() * SCREE.scale
    ctx.fillStyle = palette[index % palette.length] ?? palette[0]
    ctx.beginPath()
    ctx.ellipse(radius * Math.cos(angle), radius * Math.sin(angle), size, size * SCREE.depth, angle, 0, TAU)
    ctx.fill()
  }
  ctx.fillStyle = dust
  ctx.fillRect(-STAMP.half, -STAMP.half, STAMP.size, STAMP.size)
  ctx.restore()
}

function coolCanopy(ctx: CanvasRenderingContext2D): void {
  const { x, y, reach, midpoint } = TINT
  const tint = ctx.createLinearGradient(-x, -y, x, y)
  tint.addColorStop(0, 'rgba(2,49,61,.29)')
  tint.addColorStop(midpoint, 'rgba(1,44,55,.56)')
  tint.addColorStop(1, 'rgba(4,21,38,.78)')
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = tint
  ctx.fillRect(-reach, -reach, reach + reach, reach + reach)
}

function hasStreetBed(item: Stamp): boolean {
  return item.feature === 'tree' && (item.kind === 'city-old-town' || item.kind === 'city-downtown')
}

/** Project the actual cutout. The normal-lit sheet supplies the leaf and stone relief. */
function drawBaked(ctx: CanvasRenderingContext2D, feature: BakedFeature, item: Stamp, night: boolean, rotation: number): void {
  const variant = SCENERY_VARIANTS[item.variant] ?? 1
  const dark = item.kind === 'dark-forest'
  const season = !dark && variant === SCENERY_VARIANTS.length ? 'spring' : 'summer'
  const sprite = feature === 'tree' ? treeSpriteKind(season, variant) : propSpriteKind(ART[feature], variant)
  const art = getSceneryBitmap(sprite, night)
  if (!art) throw new Error('Zone artwork requires the loaded scenery atlas')
  const sun = WORLD_LIGHTING.sunShadowDirection
  const length = HEIGHT[feature] * (dark ? CANOPY_SHADE.depth : 1)
  ctx.save()
  ctx.translate(sun.x * length, sun.y * length)
  ctx.rotate(rotation)
  ctx.drawImage(art, -STAMP.center, -STAMP.center, STAMP.subject, STAMP.subject)
  ctx.restore()
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = night ? 'rgba(2,9,17,.48)' : 'rgba(10,21,11,.4)'
  ctx.fillRect(-STAMP.half, -STAMP.half, STAMP.size, STAMP.size)
  ctx.globalCompositeOperation = 'destination-over'
  if (feature === 'tree') drawFoliageShade(ctx, dark)
  if (feature === 'boulder') drawScree(ctx, variant, night)
  ctx.globalCompositeOperation = 'source-over'
  ctx.rotate(rotation)
  if (hasStreetBed(item)) plantStreetTree(ctx, variant, night)
  ctx.drawImage(art, -STAMP.center, -STAMP.center, STAMP.subject, STAMP.subject)
  if (dark) coolCanopy(ctx)
}

function toyAppearance(feature: KidsZoneFeature, variant: SceneryVariant, night: boolean, finish: number) {
  if (isBedroomZoneFeature(feature)) return {
    art: bedroomZoneBitmap(feature, variant, night, finish),
    shadow: projectSunShadow(STAMP_ORIGIN, STAMP.subject * BEDROOM_RELIEF[feature]),
  }

  const art = getSceneryBitmap(propSpriteKind(feature, variant), night)
  if (!art) throw new Error('Zone artwork requires the loaded scenery atlas')
  return { art, shadow: sceneryShadowCenter({ ...STAMP_ORIGIN, kind: feature, size: STAMP.subject }) }
}

function drawToyCutout(ctx: CanvasRenderingContext2D, art: HTMLCanvasElement, rotation: number): void {
  ctx.save()
  ctx.rotate(rotation)
  ctx.drawImage(art, -STAMP.center, -STAMP.center, STAMP.subject, STAMP.subject)
  ctx.restore()
}

function drawToy(ctx: CanvasRenderingContext2D, feature: KidsZoneFeature, item: Stamp, night: boolean, rotation: number): void {
  const appearance = toyAppearance(feature, SCENERY_VARIANTS[item.variant] ?? 1, night, item.finish ?? 0)
  ctx.save()
  ctx.translate(appearance.shadow.x, appearance.shadow.y)
  drawToyCutout(ctx, appearance.art, rotation)
  ctx.restore()
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = night ? 'rgba(2,7,22,.46)' : 'rgba(13,17,49,.42)'
  ctx.fillRect(-STAMP.half, -STAMP.half, STAMP.size, STAMP.size)
  ctx.globalCompositeOperation = 'source-over'
  drawToyCutout(ctx, appearance.art, rotation)
}

const LARGE_STAMPS = new Set<ZoneItem['feature']>(['cottage', 'market', 'farmstead', 'city-marina', 'crowd', 'boulder', 'pine', 'birch', 'outcrop'])

function stampPixels(feature: ZoneItem['feature']): number {
  if (feature === 'tree' || feature === 'casino' || isRoomLandmark(feature)) return STAMP.canopy
  if (LARGE_STAMPS.has(feature) || feature.endsWith('-block') || isDesertFeature(feature)) return STAMP.large
  return STAMP.small
}

export function zoneSpriteRotation(item: Stamp): number {
  if (isKidsZoneFeature(item.feature)) return 0
  // Hold long cast shadows in world space. Rotate small details in the compositor.
  switch (item.feature) {
    case 'tree': case 'boulder': case 'log':
      return 0
    default: return item.angle
  }
}

const LEDGE_DUST = .29
const FIREFLIES = [
  { x: -44, y: 23, halo: 9 }, { x: 38, y: -35, halo: 7 },
] as const

function dressWoodland(ctx: CanvasRenderingContext2D, item: Stamp, night: boolean): void {
  const dark = item.kind === 'dark-forest'
  ctx.globalCompositeOperation = 'destination-over'
  if (item.feature === 'outcrop') {
    ctx.globalAlpha = LEDGE_DUST
    drawScree(ctx, item.variant, night)
    return
  }
  drawFoliageShade(ctx, dark)
  if (!dark) return
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = HALF
  coolCanopy(ctx)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  const fly = FIREFLIES[item.variant]
  if (night && fly) meadowLight(ctx, fly.x, fly.y, fly.halo, false)
}

function woodland(feature: ZoneItem['feature']): boolean {
  return feature === 'pine' || feature === 'birch'
}

function marshBed(item: Stamp): boolean {
  return item.feature === 'reeds' && item.kind === 'wetlands'
}

function paintStamp(item: Stamp, night: boolean, frame: number, rotation: number): HTMLCanvasElement {
  const pixels = stampPixels(item.feature)
  const { canvas, context } = createArtCanvas(pixels)
  context.translate(pixels * HALF, pixels * HALF)
  context.scale(pixels / STAMP.size, pixels / STAMP.size)
  const { feature, variant, finish = 0 } = item
  if (isKidsZoneFeature(feature)) {
    drawToy(context, feature, item, night, rotation)
    return canvas
  }
  switch (feature) {
    case 'tree': case 'shrub': case 'flowers': case 'boulder': case 'log':
      drawBaked(context, feature, item, night, rotation)
      break
    default:
      context.rotate(rotation)
      if (marshBed(item)) drawRushBed(context, variant, night)
      drawZoneArt(context, { feature, variant, finish, ...(item.rally && { rally: true }) }, frame, night)
      if (woodland(feature) || feature === 'outcrop') dressWoodland(context, item, night)
  }
  return canvas
}

function cachedStamp(key: string): HTMLCanvasElement | undefined {
  const cached = stamps.get(key)
  if (!cached) return undefined
  stamps.delete(key)
  stamps.set(key, cached)
  return cached
}

function toyStampTurn(angle: number): number {
  const turn = Math.round(angle / TOY_ROTATION_STEP)
  return (turn % TOY_ANGLE_STEPS + TOY_ANGLE_STEPS) % TOY_ANGLE_STEPS
}

/** Bound CPU-side canvas storage independently of track footprint and scene texture lifetime. */
export function createZoneStamp(item: Stamp, night: boolean, frame: number): HTMLCanvasElement {
  const { kind, feature, variant, finish = 0 } = item
  const toy = isKidsZoneFeature(feature)
  const turn = toy ? toyStampTurn(item.angle) : Math.round((item.angle - zoneSpriteRotation(item)) / ROTATION_STEP)
  // Only baked foliage and rocks depend on the planting context. Toys keep
  // their own rotation steps and finishes across every brush that uses them.
  const habitat = (woodland(feature) && kind === 'dark-forest') || marshBed(item)
  const planting = item.rally ? 'rally' : Object.hasOwn(HEIGHT, feature) || habitat ? kind : ''
  const key = [planting, feature, variant, finish, night, frame, turn].join(':')
  const cached = cachedStamp(key)
  if (cached) return cached
  return retainStamp(key, paintStamp(item, night, frame, turn * (toy ? TOY_ROTATION_STEP : ROTATION_STEP)))
}

// Cache the narrow overhang separately so neighboring warehouses can share
// their lot stamp even when their shadows point in different local directions.
const GANTRY = { left: 54, top: 36, width: 108, height: 176, density: 2 }
export function drawCraneStamp(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean): void {
  const key = `crane:${item.angle}:${night}`
  const { left, top, width, height, density } = GANTRY
  let stamp = cachedStamp(key)
  if (!stamp) {
    const { context, canvas } = createArtCanvas(width * density, height * density)
    context.scale(density, density)
    context.translate(left, top)
    drawHarborCrane(context, item.angle, night)
    stamp = retainStamp(key, canvas)
  }
  ctx.save()
  ctx.translate(item.x, item.y)
  ctx.rotate(item.angle)
  ctx.scale(item.size / BOOM.unit, item.size / BOOM.unit)
  ctx.drawImage(stamp, -left, -top, width, height)
  ctx.restore()
}

const PAVING_PIXELS = 80
const LONG_PAVING = 2.2
const pavingKeys = new WeakMap<ZoneItem, string>()

function pavingKey(item: ZoneItem): string {
  const cached = pavingKeys.get(item)
  if (cached) return cached
  const key = ['ground', item.feature, item.variant, item.finish ?? 0, item.angle, item.bend, item.curbAccess, item.cast, JSON.stringify(item.frontage ?? item.desertLinks)].join(':')
  pavingKeys.set(item, key)
  return key
}

/** Flyovers run at a lower zoom. Reuse the existing canvas budget for the
 * curved pavement and projected shadow so neither is redrawn per frame. */
export function pavingScale(item: ZoneItem): number {
  return item.curbAccess && item.curbAccess > CURB_ACCESS.maxDepth ? LONG_PAVING : ZONE_STAMP_SCALE
}

export function flyoverPaving(item: ZoneItem, night: boolean): HTMLCanvasElement {
  const key = `${pavingKey(item)}:${night}`
  const cached = cachedStamp(key)
  if (cached) return cached
  const { context, canvas } = createArtCanvas(PAVING_PIXELS)
  context.translate(PAVING_PIXELS * HALF, PAVING_PIXELS * HALF)
  const scale = PAVING_PIXELS / (STAMP.subject * pavingScale(item))
  context.scale(scale, scale)
  context.rotate(-item.angle)
  drawBlockGround(context, { ...item, x: 0, y: 0, size: STAMP.subject }, night)
  return retainStamp(key, canvas)
}

function retainStamp(key: string, stamp: HTMLCanvasElement): HTMLCanvasElement {
  cachedBytes += stamp.width * stamp.height * PIXEL_BYTES
  while (cachedBytes > CACHE_BYTES) {
    const oldest = stamps.entries().next().value
    if (!oldest) break
    cachedBytes -= oldest[1].width * oldest[1].height * PIXEL_BYTES
    stamps.delete(oldest[0])
  }
  stamps.set(key, stamp)
  return stamp
}

export function zoneThumbnail(kind: ZoneKind, environment: TrackEnvironmentId): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(PREVIEW.size)
  const definition = zoneDefinition(environment, kind)
  const stamp = createZoneStamp({ kind, feature: definition.thumbnail, variant: definition.thumbnailVariant ?? 0, angle: 0 }, false, 0)
  context.drawImage(stamp, PREVIEW.offset, PREVIEW.offset, PREVIEW.width, PREVIEW.width)
  canvas.setAttribute('aria-hidden', 'true')
  return canvas
}
