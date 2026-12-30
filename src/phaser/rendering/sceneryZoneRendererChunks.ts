import { DISTRICT_COUNTS, type DistrictFeature } from '@/presentation/environments/districtCatalog'
import { isTallZoneItem } from './sceneryHeight'
import { hasDesertGround } from '@/presentation/environments/desert/forecourt'
import { isRaised } from '@/presentation/environments/reliefAtlas'
import { isRoomLandmark } from '@/presentation/environments/kidsRoom/landmarks'
import { hasMeadowLayer } from '@/presentation/environments/meadow/meadowAtlas'
import { hasCityLayer } from '@/presentation/environments/cityscape/cityRelief'
import { isDesertFeature } from '@/presentation/environments/desert/catalog'
import { trimZoneTile } from './zoneTileTrim'
import type { SceneTile, SceneTiles } from '@/presentation/environments/kidsRoom/roomScenes'
import { drawBlockGround } from '@/presentation/environments/blockGround'
import { zoneCellKey } from '@/domain/track/sceneryZones'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { createRoomBase, createCityBase, createDistrictBody, createMeadowBase, createReliefBase, createTowerBase, createZoneStamp, drawCraneStamp, ZONE_STAMP_SCALE, zoneSpriteRotation } from '@/presentation/environments/zoneStamps'

import { ZONE_CHUNK_SIZE as CHUNK_SIZE, zoneStampBounds } from '@/presentation/environments/zoneViewBounds'
import { MAX_RACE_ZONE_TEXTURES, OFF_ROAD_CHUNKS, ROAD_DETAIL_CHUNKS, type ZoneRaceCoverage } from './sceneryZoneRaceCoverage'

const RGBA_BYTES = 4
export const CHUNK_TEXTURE_BUDGET = 23_068_672 // 22 MiB
const CHUNK_PIXELS_PER_UNIT = {
  double: 2, supersampled: 1.5, native: 1, half: .5, quarter: .25, eighth: .125,
  sixteenth: .0625, thirtySecond: .03125,
}
const RESOLUTION_DIVISORS = [...Object.values(CHUNK_PIXELS_PER_UNIT).map(density => 1 / density), CHUNK_SIZE]
const DESERT_DENSITIES = { fine: .875, medium: .75 }
const MAX_DETAIL_DIVISOR = 1 / CHUNK_PIXELS_PER_UNIT.double
const ROAD_DETAIL_DIVISOR = 1 / CHUNK_PIXELS_PER_UNIT.half
const OFF_ROAD_DIVISOR = 1 / CHUNK_PIXELS_PER_UNIT.eighth
const OFF_ROAD_RESERVE_DIVISOR = 1 / CHUNK_PIXELS_PER_UNIT.sixteenth
export const ZONE_CHUNK_GUTTER = 1
const GUTTER_SIDES = 2
const RADIUS_RATIO = 0.5

interface MutableBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ZoneChunk {
  readonly scene?: SceneTile
  layers?: 'tall' | 'mixed'
  readonly bounds: MutableBounds
  readonly items: ZoneItem[]
}

interface ZoneChunkPlan {
  readonly chunks: Map<string, ZoneChunk>
  readonly allowedTiles: ReadonlyMap<string, number> | undefined
}

function addStampToChunk(plan: ZoneChunkPlan, x: number, y: number, bounds: WorldBounds, item: ZoneItem): void {
  const key = zoneCellKey(x, y)
  if (plan.allowedTiles && !plan.allowedTiles.has(key)) return
  const left = Math.max(x * CHUNK_SIZE, Math.floor(bounds.left))
  const top = Math.max(y * CHUNK_SIZE, Math.floor(bounds.top))
  const right = Math.min((x + 1) * CHUNK_SIZE, Math.ceil(bounds.right))
  const bottom = Math.min((y + 1) * CHUNK_SIZE, Math.ceil(bounds.bottom))
  const chunk = plan.chunks.get(key)
  if (!chunk) {
    plan.chunks.set(key, { bounds: { left, top, right, bottom }, items: [item] })
    return
  }
  chunk.bounds.left = Math.min(chunk.bounds.left, left)
  chunk.bounds.top = Math.min(chunk.bounds.top, top)
  chunk.bounds.right = Math.max(chunk.bounds.right, right)
  chunk.bounds.bottom = Math.max(chunk.bounds.bottom, bottom)
  chunk.items.push(item)
}

function addStampToChunks(plan: ZoneChunkPlan, item: ZoneItem, window: WorldBounds | undefined): void {
  const bounds = zoneStampBounds(item)
  const firstX = Math.floor(Math.max(bounds.left, window?.left ?? -Infinity) / CHUNK_SIZE)
  const firstY = Math.floor(Math.max(bounds.top, window?.top ?? -Infinity) / CHUNK_SIZE)
  const endX = Math.ceil(Math.min(bounds.right, window?.right ?? Infinity) / CHUNK_SIZE)
  const endY = Math.ceil(Math.min(bounds.bottom, window?.bottom ?? Infinity) / CHUNK_SIZE)
  for (let y = firstY; y < endY; y += 1) {
    for (let x = firstX; x < endX; x += 1) addStampToChunk(plan, x, y, bounds, item)
  }
}

export function planZoneChunks(
  items: readonly ZoneItem[], window?: WorldBounds, allowedTiles?: ReadonlyMap<string, number>, scenes?: SceneTiles, motion?: ZoneMotion,
): ReadonlyMap<string, ZoneChunk> {
  const plan: ZoneChunkPlan = { chunks: new Map(), allowedTiles }
  if (scenes) {
    for (const [key, scene] of scenes(window, allowedTiles)) {
      plan.chunks.set(key, { bounds: { ...scene.bounds }, scene, items: [] })
    }
  }
  for (const item of items) addStampToChunks(plan, item, window)
  if (motion) for (const chunk of plan.chunks.values()) classifyLayers(chunk, motion)
  return plan.chunks
}

function district(feature: ZoneItem['feature']): feature is DistrictFeature {
  return Object.hasOwn(DISTRICT_COUNTS, feature)
}

// Old Town and freight animate their fittings only. Their main roof
// still needs a fixed frame above cars, unlike a fully projected tower.
function tallStamp(item: ZoneItem, motion: ZoneMotion): boolean {
  if (district(item.feature)) return item.feature !== 'downtown-block' || !motion.projectLandmarks
  if (!isTallZoneItem(item)) return false
  if (motion.projectMeadow && hasMeadowLayer(item)) return false
  return !motion.projectLandmarks || !(isRaised(item) || hasCityLayer(item))
}

function classifyLayers(chunk: ZoneChunk, motion: ZoneMotion): void {
  let ground = !!chunk.scene, tall = false
  for (const item of chunk.items) {
    if (tallStamp(item, motion)) tall = true
    else ground = true
    if (district(item.feature) || hasDesertGround(item)) ground = true
  }
  if (tall) chunk.layers = ground ? 'mixed' : 'tall'
}

const TWO_FRAMES = 2
function frameCount(chunk: ZoneChunk): number {
  return chunk.layers === 'mixed' ? TWO_FRAMES : 1
}

export function zoneChunkTextureBounds(bounds: WorldBounds, divisor: number): WorldBounds {
  return {
    left: Math.floor(bounds.left / divisor) * divisor, top: Math.floor(bounds.top / divisor) * divisor,
    right: Math.ceil(bounds.right / divisor) * divisor, bottom: Math.ceil(bounds.bottom / divisor) * divisor,
  }
}

export function zoneChunkTextureBytes(chunk: ZoneChunk, divisor: number): number {
  const bounds = zoneChunkTextureBounds(chunk.bounds, divisor)
  return zoneChunkPixels(bounds.right - bounds.left, divisor) *
    zoneChunkPixels(bounds.bottom - bounds.top, divisor) * RGBA_BYTES * frameCount(chunk)
}

function zoneTextureBytes(chunks: Iterable<ZoneChunk>, divisor: number, limit = Infinity): number {
  let bytes = 0
  for (const chunk of chunks) {
    bytes += zoneChunkTextureBytes(chunk, divisor)
    if (bytes > limit) break
  }
  return bytes
}

function fitZoneChunkDivisor(chunks: () => Iterable<ZoneChunk>, bytes: number, firstDivisor: number): number {
  for (const divisor of RESOLUTION_DIVISORS) {
    if (divisor >= firstDivisor && zoneTextureBytes(chunks(), divisor, bytes) <= bytes) return divisor
  }
  return CHUNK_SIZE
}

export function chooseZoneChunkDivisor(chunks: ReadonlyMap<string, ZoneChunk>): number {
  const divisor = fitZoneChunkDivisor(() => chunks.values(), CHUNK_TEXTURE_BUDGET, MAX_DETAIL_DIVISOR)
  if (divisor !== ROAD_DETAIL_DIVISOR) return divisor
  // Protect small lettering when the native-resolution tiles just exceed
  // the cap. Both intermediate densities align to the 256-unit tile grid.
  for (const chunk of chunks.values()) {
    if (!chunk.items.some(item => item.kind.startsWith('desert-') || item.feature === 'paddock')) continue
    for (const density of Object.values(DESERT_DENSITIES)) {
      if (zoneTextureBytes(chunks.values(), 1 / density, CHUNK_TEXTURE_BUDGET) <= CHUNK_TEXTURE_BUDGET) return 1 / density
    }
    break
  }
  return divisor
}

interface ZoneBakeTile {
  readonly id: string
  readonly chunk: ZoneChunk
  readonly distance: number
}

export function planRaceZoneDivisors(chunks: ReadonlyMap<string, ZoneChunk>, coverage: ZoneRaceCoverage): ReadonlyMap<string, number> {
  const ranked = [...chunks].map(([id, chunk]) => ({
    id, chunk, distance: coverage.distanceByTile.get(id) ?? OFF_ROAD_CHUNKS + 1,
  }))
  if (ranked.length > MAX_RACE_ZONE_TEXTURES) ranked.sort((a, b) => a.distance - b.distance)
  const retained = ranked.slice(0, MAX_RACE_ZONE_TEXTURES)
  const road = retained.filter(tile => tile.distance <= ROAD_DETAIL_CHUNKS)
  const offRoad = retained.filter(tile => tile.distance > ROAD_DETAIL_CHUNKS)
  return reserveRaceZoneDivisors(road, offRoad)
}

function reserveRaceZoneDivisors(road: readonly ZoneBakeTile[], offRoad: readonly ZoneBakeTile[]): ReadonlyMap<string, number> {
  const roadside = road.map(tile => tile.chunk)
  const distant = offRoad.map(tile => tile.chunk)
  const minimumOffRoadBytes = zoneTextureBytes(distant, OFF_ROAD_RESERVE_DIVISOR)
  const roadDivisor = fitZoneChunkDivisor(() => roadside, CHUNK_TEXTURE_BUDGET - minimumOffRoadBytes, ROAD_DETAIL_DIVISOR)
  const offRoadBytes = CHUNK_TEXTURE_BUDGET - zoneTextureBytes(roadside, roadDivisor)
  const offRoadDivisor = fitZoneChunkDivisor(() => distant, offRoadBytes, Math.max(OFF_ROAD_DIVISOR, roadDivisor))
  const divisors = new Map<string, number>()
  for (const { id } of road) divisors.set(id, roadDivisor)
  for (const { id } of offRoad) divisors.set(id, offRoadDivisor)
  return divisors
}

function zoneChunkPixels(worldSize: number, divisor: number): number {
  return Math.round(worldSize / divisor) + GUTTER_SIDES * ZONE_CHUNK_GUTTER
}

export interface ZoneMotion {
  readonly enabled: boolean
  readonly projectLandmarks: boolean
  readonly projectMeadow: boolean
  readonly projectRoom: boolean
}

function stampFor(item: ZoneItem, night: boolean, motion: ZoneMotion): HTMLCanvasElement {
  if (motion.projectRoom && isRoomLandmark(item.feature)) return createRoomBase(item, night)
  if (motion.projectMeadow && hasMeadowLayer(item)) return createMeadowBase(item, night)
  if (motion.projectLandmarks && item.feature === 'downtown-block') return createTowerBase(item, night)
  if (motion.projectLandmarks && isRaised(item)) return createReliefBase(item, night)
  if (motion.projectLandmarks && hasCityLayer(item)) return createCityBase(item, night)
  return createZoneStamp(item, night, 0)
}

function drawZoneStamp(context: CanvasRenderingContext2D, item: ZoneItem, source: HTMLCanvasElement, motion: ZoneMotion): void {
  const size = item.size * ZONE_STAMP_SCALE
  const half = size * RADIUS_RATIO
  const angle = motion.projectMeadow && hasMeadowLayer(item) ? item.angle : zoneSpriteRotation(item)
  if (angle === 0) {
    context.drawImage(source, item.x - half, item.y - half, size, size)
    return
  }
  context.save()
  context.translate(item.x, item.y)
  context.rotate(angle)
  context.drawImage(source, -half, -half, size, size)
  context.restore()
}

function layerStamp(item: ZoneItem, motion: ZoneMotion, night: boolean, mixed: boolean, tall: boolean) {
  if (!mixed) return stampFor(item, night, motion)
  const { feature } = item
  if (!district(feature)) return tallStamp(item, motion) === tall ? stampFor(item, night, motion) : undefined
  if (!tall) return feature === 'downtown-block' ? createTowerBase(item, night) : createCityBase(item, night)
  if (feature === 'downtown-block' && motion.projectLandmarks) return
  return createDistrictBody(feature, item, night, motion.projectLandmarks)
}

function paintLayer(ctx: CanvasRenderingContext2D, chunk: ZoneChunk, motion: ZoneMotion, night: boolean, tall: boolean) {
  if (!tall) {
    chunk.scene?.paint(ctx, night, motion.projectRoom)
    for (const item of chunk.items) drawBlockGround(ctx, item, night)
  }
  const mixed = chunk.layers === 'mixed'
  // Animated cranes bake only their supports. A still crane includes its boom.
  const paintCrane = !mixed || (motion.enabled ? !tall : tall)
  for (const item of chunk.items) {
    const image = layerStamp(item, motion, night, mixed, tall)
    if (image) drawZoneStamp(ctx, item, image, motion)
    if (item.crane && paintCrane) drawCraneStamp(ctx, item, night, motion.enabled)
  }
}

// Stack two clipped frames only for mixed tiles, retaining one texture and
// one visibility window. Never let a crossing stamp spill into the other frame.
export function bakeZoneChunk(chunk: ZoneChunk, divisor: number, night: boolean, trimDesert: boolean, motion: ZoneMotion) {
  const bounds = zoneChunkTextureBounds(chunk.bounds, divisor)
  const trim = trimDesert && chunk.items.some(item => isDesertFeature(item.feature))
  const width = zoneChunkPixels(bounds.right - bounds.left, divisor)
  const height = zoneChunkPixels(bounds.bottom - bounds.top, divisor)
  const frames = frameCount(chunk)
  const { canvas, context } = createArtCanvas(width, height * frames, trim ? { willReadFrequently: true } : undefined)
  const scale = 1 / divisor
  for (let frame = 0; frame < frames; frame++) {
    if (frames > 1) {
      context.save()
      context.beginPath()
      context.rect(0, frame * height, width, height)
      context.clip()
    }
    context.setTransform(scale, 0, 0, scale, ZONE_CHUNK_GUTTER - bounds.left * scale, frame * height + ZONE_CHUNK_GUTTER - bounds.top * scale)
    paintLayer(context, chunk, motion, night, frame > 0 || chunk.layers === 'tall')
    if (frames > 1) context.restore()
  }
  return trim ? trimZoneTile(context, bounds, divisor, ZONE_CHUNK_GUTTER, frames) : { canvas, bounds }
}

export function* tileKeys({ left, right, top, bottom }: WorldBounds): Iterable<string> {
  if (![left, right, top, bottom].every(Number.isFinite)) return
  for (let y = top / CHUNK_SIZE; y < bottom / CHUNK_SIZE; y++) {
    for (let x = left / CHUNK_SIZE; x < right / CHUNK_SIZE; x++) yield zoneCellKey(x, y)
  }
}
