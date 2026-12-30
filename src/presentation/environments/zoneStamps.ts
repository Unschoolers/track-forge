import { drawDesertFoundation } from './desert/art'
import type { RaisedItem } from './reliefAtlas'
import { drawPlatformBase } from './kidsRoom/stationArt'
import { drawMeadowBase } from './meadow/meadowBase'
import { paintCityBase } from './cityscape/cityRelief'
import type { DistrictFeature } from './districtCatalog'
import { drawDistrictBase, drawDistrictBody } from './districtArt'
import { isRoomLandmark, ROOM_LANDMARKS } from './kidsRoom/landmarks'
import { isDesertFeature } from './desert/catalog'
import { BOOM, drawHarborCrane } from './harborCrane'
import { CURB_ACCESS } from './zoneItem'
import { drawBlockGround } from './blockGround'
import { TAU } from '@/domain/config'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { SCENERY_VARIANTS } from '@/domain/track/sceneryTransform'
import { projectSunShadow } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import { createArtCanvas } from './meadowBitmapArt'
import { bedroomZoneBitmap, bedroomZoneCell, type BedroomZoneFeature, isBedroomZoneFeature } from './sceneryBitmapArt'
import { crownCells, type CrownSpecies, drawDarkCrown } from './meadow/woodlandCrown'
import { drawRushBed } from './meadow/planting'
import { drawZoneArt, type ZoneArtFeature } from './zoneArt'
import { drawZonePlanting, type PlantingFeature } from './zoneArtPlanting'
import { drawZoneBoulder, drawZoneLog } from './zoneArtMeadowDetails'
import { drawZoneToy } from './kidsRoom/zoneToyArt'
import type { ZoneFeature, ZoneItem } from './zoneItem'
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
const CANOPY_SHADE = { core: 8, edge: 72, falloff: .62 }
const CACHE_BYTES = 10_485_760 // 10 MiB
const PIXEL_BYTES = 4
const stamps = new Map<string, HTMLCanvasElement>()
let cachedBytes = 0

const BEDROOM_RELIEF = {
  'kids-sock': .065, 'kids-bricks': .14, 'kids-yarn': .11, 'kids-pillow': .075,
  'kids-teddy': .16,
}
const STAMP_ORIGIN = { x: 0, y: 0 }

type Planting = PlantingFeature | 'boulder' | 'log'
const PLANTING = new Set<ZoneFeature>(['tree', 'shrub', 'flowers', 'boulder', 'log'] satisfies Planting[])

function isZonePlanting(feature: ZoneFeature): feature is Planting {
  return PLANTING.has(feature)
}

type Stamp = Pick<ZoneItem, 'kind' | 'feature' | 'variant' | 'angle' | 'finish' | 'rally'>

function drawFoliageShade(ctx: CanvasRenderingContext2D): void {
  const { core, edge, falloff } = CANOPY_SHADE
  const shade = ctx.createRadialGradient(0, 0, core, 0, 0, edge)
  shade.addColorStop(0, 'rgba(23,41,6,.75)')
  shade.addColorStop(falloff, 'rgba(21,47,12,.34)')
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

function drawToyCutout(ctx: CanvasRenderingContext2D, art: HTMLCanvasElement, rotation: number): void {
  ctx.save()
  ctx.rotate(rotation)
  ctx.drawImage(art, -STAMP.center, -STAMP.center, STAMP.subject, STAMP.subject)
  ctx.restore()
}

export function zoneStampBitmapCells(feature: ZoneFeature) {
  if (crown(feature)) return crownCells(feature)
  return isBedroomZoneFeature(feature) ? SCENERY_VARIANTS.map(variant => bedroomZoneCell(feature, variant)) : []
}

function drawBedroomToy(ctx: CanvasRenderingContext2D, item: Stamp & { readonly feature: BedroomZoneFeature }, night: boolean, rotation: number): void {
  const { feature, variant, finish = 0 } = item
  const art = bedroomZoneBitmap(feature, SCENERY_VARIANTS[variant] ?? 1, night, finish)
  const shadow = projectSunShadow(STAMP_ORIGIN, STAMP.subject * BEDROOM_RELIEF[feature])
  ctx.save()
  ctx.translate(shadow.x, shadow.y)
  drawToyCutout(ctx, art, rotation)
  ctx.restore()
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = night ? 'rgba(2,7,22,.46)' : 'rgba(13,17,49,.42)'
  ctx.fillRect(-STAMP.half, -STAMP.half, STAMP.size, STAMP.size)
  ctx.globalCompositeOperation = 'source-over'
  drawToyCutout(ctx, art, rotation)
}

const LARGE_STAMPS = new Set<ZoneItem['feature']>(['cottage', 'market', 'farmstead', 'city-marina', 'crowd', 'boulder', 'pine', 'birch', 'outcrop'])

function stampPixels(feature: ZoneItem['feature']): number {
  if (feature === 'tree' || feature === 'casino' || isRoomLandmark(feature)) return STAMP.canopy
  if (LARGE_STAMPS.has(feature) || feature.endsWith('-block') || isDesertFeature(feature)) return STAMP.large
  return STAMP.small
}

function crown(feature: ZoneFeature): feature is CrownSpecies {
  return woodland(feature) || feature === 'tree' || feature === 'shrub'
}

export function zoneSpriteRotation(item: Stamp): number {
  if (isKidsZoneFeature(item.feature) || (item.kind === 'dark-forest' && crown(item.feature))) return 0
  // Hold long cast shadows in world space. Rotate small details in the compositor.
  switch (item.feature) {
    case 'tree': case 'boulder': case 'log':
      return 0
    default: return item.angle
  }
}

const LEDGE_DUST = .29

function dressWoodland(ctx: CanvasRenderingContext2D, item: Stamp, night: boolean): void {
  ctx.globalCompositeOperation = 'destination-over'
  if (item.feature === 'outcrop') {
    ctx.globalAlpha = LEDGE_DUST
    drawScree(ctx, item.variant, night)
  } else drawFoliageShade(ctx)
}

function woodland(feature: ZoneFeature): feature is 'pine' | 'birch' {
  return feature === 'pine' || feature === 'birch'
}

function marshBed(item: Stamp): boolean {
  return item.feature === 'reeds' && item.kind === 'wetlands'
}

export function createRoomBase({ feature, variant }: ZoneItem, night: boolean): HTMLCanvasElement {
  if (!isRoomLandmark(feature)) throw new Error('Missing room base')
  const key = `room-base:${feature}:${variant}:${night}`
  const cached = cachedStamp(key)
  if (cached) return cached
  const { canvas, context } = stampSurface(STAMP.canopy)
  if (feature === 'toy-depot') drawPlatformBase(context, night)
  else ROOM_LANDMARKS[feature](context, variant, night, true)
  return retainStamp(key, canvas)
}

export function createMeadowBase(item: ZoneItem, night: boolean): HTMLCanvasElement {
  const key = ['meadow-base', item.kind, item.feature, item.variant, item.finish ?? 0, night].join(':')
  const cached = cachedStamp(key)
  if (cached) return cached
  const { canvas, context } = stampSurface(stampPixels(item.feature))
  drawMeadowBase(context, item, night)
  if (woodland(item.feature) || item.feature === 'outcrop') dressWoodland(context, item, night)
  return retainStamp(key, canvas)
}

export function createReliefBase(item: RaisedItem, night: boolean): HTMLCanvasElement {
  const { kind, feature, variant, finish = 0 } = item
  const turn = Math.round((item.angle - zoneSpriteRotation(item)) / ROTATION_STEP)
  const key = ['base', kind, feature, variant, finish, turn, night].join(':')
  const cached = cachedStamp(key)
  if (cached) return cached
  const { canvas, context } = stampSurface(stampPixels(feature))
  if (isDesertFeature(feature)) drawDesertFoundation(context, { feature, variant, finish }, night, true)
  else drawZonePlanting(context, { kind, feature, variant }, night, turn * ROTATION_STEP, true)
  return retainStamp(key, canvas)
}

export function createCityBase(item: ZoneItem, night: boolean): HTMLCanvasElement {
  const key = ['city-base', item.feature, item.variant, item.finish ?? 0, night].join(':')
  const cached = cachedStamp(key)
  if (cached) return cached
  const { canvas, context } = stampSurface(stampPixels(item.feature))
  paintCityBase(context, item, night)
  return retainStamp(key, canvas)
}

export function createTowerBase({ variant, finish = 0 }: Stamp, night: boolean): HTMLCanvasElement {
  const key = `tower-base:${variant}:${finish}:${night}`
  const cached = cachedStamp(key)
  if (cached) return cached
  const { canvas, context } = stampSurface(STAMP.large)
  drawDistrictBase(context, 'downtown-block', variant, night, finish)
  return retainStamp(key, canvas)
}

export function createDistrictBody(feature: DistrictFeature, { variant, finish = 0 }: Stamp, night: boolean, moving: boolean) {
  const key = `district-body:${feature}:${variant}:${finish}:${night}:${moving}`
  const cached = cachedStamp(key)
  if (cached) return cached
  const { canvas, context } = stampSurface(STAMP.large)
  drawDistrictBody(context, feature, variant, { night, finish, moving })
  return retainStamp(key, canvas)
}

function stampSurface(pixels: number) {
  const { canvas, context } = createArtCanvas(pixels)
  context.translate(pixels * HALF, pixels * HALF)
  context.scale(pixels / STAMP.size, pixels / STAMP.size)
  return { canvas, context }
}

function paintStamp(item: Stamp, night: boolean, frame: number, rotation: number): HTMLCanvasElement {
  const { canvas, context } = stampSurface(stampPixels(item.feature))
  const { feature } = item
  if (item.kind === 'dark-forest' && crown(feature)) {
    drawDarkCrown(context, feature, item.variant, night, rotation)
  } else if (isBedroomZoneFeature(feature)) drawBedroomToy(context, { ...item, feature }, night, rotation)
  else if (isKidsZoneFeature(feature)) drawZoneToy(context, { ...item, feature }, night, rotation)
  else if (isZonePlanting(feature)) drawPlanting(context, { ...item, feature }, night, rotation)
  else paintOtherStamp(context, { ...item, feature }, night, frame, rotation)
  return canvas
}

function drawPlanting(ctx: CanvasRenderingContext2D, item: Stamp & { readonly feature: Planting }, night: boolean, rotation: number): void {
  const { feature } = item
  if (feature === 'log') drawZoneLog(ctx, item, night, rotation)
  else if (feature === 'boulder') drawZoneBoulder(ctx, item.variant, night, rotation)
  else drawZonePlanting(ctx, { ...item, feature }, night, rotation)
}

function paintOtherStamp(ctx: CanvasRenderingContext2D, item: Stamp & { readonly feature: ZoneArtFeature }, night: boolean, frame: number, rotation: number): void {
  const { feature, variant, finish = 0, rally } = item
  ctx.rotate(rotation)
  if (marshBed(item)) drawRushBed(ctx, variant, night)
  drawZoneArt(ctx, { feature, variant, finish, ...(rally && { rally: true }) }, frame, night)
  if (woodland(feature) || feature === 'outcrop') dressWoodland(ctx, item, night)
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
  // Plantings and illustrated toys have a zone palette. The existing bedroom
  // crops keep their rotation and finish across brushes.
  const habitat = (woodland(feature) && kind === 'dark-forest') || marshBed(item)
  const contextual = isZonePlanting(feature) || habitat || (toy && !isBedroomZoneFeature(feature))
  const planting = item.rally ? 'rally' : contextual ? kind : ''
  const key = [planting, feature, variant, finish, night, frame, turn].join(':')
  const cached = cachedStamp(key)
  if (cached) return cached
  return retainStamp(key, paintStamp(item, night, frame, turn * (toy ? TOY_ROTATION_STEP : ROTATION_STEP)))
}

// Cache the narrow overhang separately so neighboring warehouses can share
// their lot stamp even when their shadows point in different local directions.
const GANTRY = { left: 54, top: 36, width: 108, height: 176, density: 2 }
const ACTIVE_GANTRY = { ...GANTRY, left: 62, width: 124, top: 50, height: 190 }
export function drawCraneStamp(ctx: CanvasRenderingContext2D, item: ZoneItem, night: boolean, moving = false): void {
  const key = `crane:${item.angle}:${night}:${moving}`
  const { left, top, width, height, density } = moving ? ACTIVE_GANTRY : GANTRY
  let stamp = cachedStamp(key)
  if (!stamp) {
    const { context, canvas } = createArtCanvas(width * density, height * density)
    context.scale(density, density)
    context.translate(left, top)
    drawHarborCrane(context, item.angle, night, moving)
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
