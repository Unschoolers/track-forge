import daylightUrl from '@/assets/environments/daylight.webp?url&no-inline'
import shouldersUrl from '@/assets/environments/shoulders.webp?url&no-inline'
import { daylightArt, lightGround, type DaylightArt } from './daylightArt'
import type { SurfaceId } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { CITY_TERRAIN_ART, DESERT_TERRAIN_ART, KIDS_ROOM_TERRAIN_ART, MEADOW_TERRAIN_ART, type BitmapTerrainPalette } from './bitmapTerrainPalette'
import snowGroundUrl from '@/assets/weather/snow-ground.webp?url&no-inline'
import snowUrl from '@/assets/weather/snow-piles.webp?url&no-inline'
import materialsUrl from '@/assets/environments/meadow/materials.webp?url&no-inline'
import patchesUrl from '@/assets/environments/meadow/patches.webp?url&no-inline'
import meadowGroundUrl from '@/assets/environments/meadow/ground.webp?url&no-inline'
import desertGroundUrl from '@/assets/environments/desert/ground.webp?url&no-inline'
import cityGroundUrl from '@/assets/environments/cityscape/ground.webp?url&no-inline'
import kidsGroundUrl from '@/assets/environments/kids-room/ground.webp?url&no-inline'
import meadowRoadUrl from '@/assets/environments/meadow/roads.webp?url&no-inline'
import desertRoadUrl from '@/assets/environments/desert/roads.webp?url&no-inline'
import cityRoadUrl from '@/assets/environments/cityscape/roads.webp?url&no-inline'
import kidsRoadUrl from '@/assets/environments/kids-room/roads.webp?url&no-inline'
import meadowPolishUrl from '@/assets/environments/meadow/polish.webp?url&no-inline'
import desertPolishUrl from '@/assets/environments/desert/polish.webp?url&no-inline'
import cityPolishUrl from '@/assets/environments/cityscape/polish.webp?url&no-inline'
import kidsPolishUrl from '@/assets/environments/kids-room/polish.webp?url&no-inline'
import { POLISH_TEXTURE_SIZE, POLISH_CELLS, validatePolishAtlas } from './environmentPolishAtlas'
import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'
import { buildRoadTextureStrip, ROAD_TEXTURE_VARIANTS, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_SURFACES, validateRoadAtlasDimensions } from './roadTextureVariants'
import { finishRoadMaterial, gradeDayGround } from './daylightMaterials'
import { paintOrganicGround, type OrganicGroundTheme } from './organicGroundDetails'
import { createElevationMaterials, elevationMaterialForLevel, type ElevationMaterials } from './elevationMaterials'
import { hillMaterialsForEnvironment } from './hillMaterialProfiles'

export const GROUND_ART_SIZE = 1024

export interface EnvironmentBitmapArt {
  readonly daylight?: DaylightArt | undefined
  readonly highResolutionGround?: HTMLCanvasElement
  readonly road: Readonly<Record<SurfaceId, HTMLCanvasElement>>
  readonly patches: readonly HTMLCanvasElement[]
  readonly organicGround?: { readonly theme: OrganicGroundTheme; readonly patch: HTMLCanvasElement }
  readonly bridge?: HTMLCanvasElement
  readonly sand: HTMLCanvasElement
  readonly water: HTMLCanvasElement
  readonly elevationMaterials: ElevationMaterials<HTMLCanvasElement>
  readonly terrainPalette: BitmapTerrainPalette
}

export interface MeadowBitmapArt extends EnvironmentBitmapArt {
  readonly tree: HTMLCanvasElement
}

let artwork: Readonly<Record<'day' | 'night', MeadowBitmapArt>> | undefined
let desertArtwork: Readonly<Record<'day' | 'night', EnvironmentBitmapArt>> | undefined
let cityArtwork: Readonly<Record<'day' | 'night', EnvironmentBitmapArt>> | undefined
let kidsArtwork: Readonly<Record<'day' | 'night', EnvironmentBitmapArt>> | undefined
let loading: Promise<void> | undefined
let snowArtwork: HTMLImageElement | undefined
let snowGroundArtwork: Readonly<Record<'day' | 'night', HTMLCanvasElement>> | undefined

export function getSnowGroundArt(night: boolean): HTMLCanvasElement {
  if (!snowGroundArtwork) throw new Error('Snow ground artwork is not loaded')
  return snowGroundArtwork[night ? 'night' : 'day']
}

export function getSnowDepositArt(): HTMLImageElement {
  if (!snowArtwork) throw new Error('Snow deposit artwork is not loaded')
  return snowArtwork
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Could not load environment artwork: ${url}`))
    image.src = url
  })
}

export function createArtCanvas(width: number, height = width): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for Meadow artwork')
  return { canvas, context }
}

function extract(image: HTMLImageElement, size: number, column: number, row: number, night: boolean): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(size)
  context.drawImage(image, column * size, row * size, size, size, 0, 0, size, size)
  if (night) {
    context.globalCompositeOperation = 'source-atop'
    context.fillStyle = 'rgba(8, 24, 39, 0.54)'
    context.fillRect(0, 0, size, size)
  }
  return canvas
}

function groundArtwork(image: HTMLImageElement, environment: TrackEnvironmentId, night: boolean): HTMLCanvasElement {
  const canvas = extract(image, GROUND_ART_SIZE, 0, 0, night)
  if (!night) {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Missing ground artwork context')
    gradeDayGround(context, environment)
  }
  return canvas
}

/** Preserve the old material scale for elevation and shoreline patterns. */
function groundMaterial(source: HTMLCanvasElement): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(GROUND_TILE_SIZE)
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
  return canvas
}

function tint(source: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(source.width, source.height)
  context.drawImage(source, 0, 0)
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = color
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}

/** Reflect an inset from the existing artwork so plain material repeats with
 * continuous edges, independent of the decorative illustration around it. */
function hillSwatch(source: HTMLCanvasElement, { x, y, size }: { x: number; y: number; size: number }): HTMLCanvasElement {
  const half = GROUND_TILE_SIZE / 2
  const { canvas, context } = createArtCanvas(GROUND_TILE_SIZE)
  for (const row of [1, -1]) {
    for (const column of [1, -1]) {
      context.setTransform(column, 0, 0, row, column === 1 ? 0 : canvas.width, row === 1 ? 0 : canvas.height)
      context.drawImage(source, x, y, size, size, 0, 0, half, half)
    }
  }
  return canvas
}

function hillSwatches(environment: TrackEnvironmentId, ground: HTMLCanvasElement, detail: HTMLCanvasElement) {
  if (environment === 'kids-room') {
    const pinkFoam = hillSwatch(detail, { x: 57, y: 79, size: 46 })
    const yellowFoam = hillSwatch(detail, { x: 114, y: 12, size: 38 })
    return { ground, face: detail, lowerCap: pinkFoam, upperCap: yellowFoam }
  }
  if (environment === 'cityscape') {
    const concrete = hillSwatch(detail, { x: 70, y: 35, size: 118 })
    return { ground, face: detail, lowerCap: concrete, upperCap: concrete }
  }
  const face = environment === 'grass' ? hillSwatch(detail, { x: 12, y: 54, size: 108 }) : detail
  return { ground, face, lowerCap: ground, upperCap: ground }
}

function elevationArtwork(
  environment: TrackEnvironmentId, ground: HTMLCanvasElement, detail: HTMLCanvasElement, night: boolean,
): ElevationMaterials<HTMLCanvasElement> {
  const terrain = { grass: MEADOW_TERRAIN_ART, desert: DESERT_TERRAIN_ART, cityscape: CITY_TERRAIN_ART, 'kids-room': KIDS_ROOM_TERRAIN_ART }
  const swatches = hillSwatches(environment, ground, detail)
  const { raised } = terrain[environment][night ? 'night' : 'day']
  return createElevationMaterials(ground, ...hillMaterialsForEnvironment(environment, swatches, raised, night))
}

/** Bake once at boot; the world-tile cache and GPU layer count stay unchanged. */
function roadStrip(source: HTMLCanvasElement, environment: TrackEnvironmentId, surface: SurfaceId): HTMLCanvasElement {
  const sourceContext = source.getContext('2d')
  if (!sourceContext) throw new Error('Canvas 2D is unavailable for road artwork')
  const size = source.width
  const { canvas, context } = createArtCanvas(size, size * ROAD_TEXTURE_VARIANTS)
  const pixels = sourceContext.getImageData(0, 0, size, size)
  const strip = context.createImageData(canvas.width, canvas.height)
  strip.data.set(buildRoadTextureStrip(pixels.data, size))
  context.putImageData(strip, 0, 0)
  finishRoadMaterial(context, environment, surface)
  return canvas
}

function roadAtlas(image: HTMLImageElement, environment: TrackEnvironmentId): Readonly<Record<'day' | 'night', EnvironmentBitmapArt['road']>> {
  validateRoadAtlasDimensions(image.naturalWidth, image.naturalHeight)
  const cell = (surface: SurfaceId) => roadStrip(extract(image, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_SURFACES.indexOf(surface), 0, false), environment, surface)
  const day = { street: cell('street'), dirt: cell('dirt'), ice: cell('ice') }
  // Bake the costly three-variant strip only once per surface. Night
  // lighting is a single color pass over the same finished strip.
  const shade = (surface: SurfaceId) => tint(day[surface], 'rgba(8, 24, 39, 0.54)')
  return { day, night: { street: shade('street'), dirt: shade('dirt'), ice: shade('ice') } }
}

/** Decode the bundled, generated WebP atlases before creating any scenes.
 * No remote requests, per-frame image decoding or silent asset-load failures. */
const polish = (image: HTMLImageElement, night: boolean) => {
  const cell = (kind: keyof typeof POLISH_CELLS) => {
    const [x, y] = POLISH_CELLS[kind]
    return extract(image, POLISH_TEXTURE_SIZE, x, y, night)
  }
  return { water: cell('water'), elevation: cell('elevation'), patch: cell('patch'), bridge: cell('bridge') }
}

function buildDesert(night: boolean, desertGround: HTMLImageElement, desertPolish: HTMLImageElement, desertRoads: ReturnType<typeof roadAtlas>): EnvironmentBitmapArt {
  const detail = polish(desertPolish, night)
  const highResolutionGround = groundArtwork(desertGround, 'desert', night)
  const ground = groundMaterial(highResolutionGround)
  return {
    elevationMaterials: elevationArtwork('desert', ground, detail.elevation, night),
    highResolutionGround,
    road: desertRoads[night ? 'night' : 'day'],
    water: detail.water,
    bridge: detail.bridge,
    sand: tint(ground, night ? 'rgba(125,103,82,0.25)' : 'rgba(250,221,161,0.30)'),
    patches: [],
    organicGround: { theme: 'desert', patch: detail.patch },
    terrainPalette: DESERT_TERRAIN_ART[night ? 'night' : 'day'],
  }
}

function buildCity(night: boolean, cityGround: HTMLImageElement, cityPolish: HTMLImageElement, cityRoads: ReturnType<typeof roadAtlas>): EnvironmentBitmapArt {
  const detail = polish(cityPolish, night)
  const highResolutionGround = groundArtwork(cityGround, 'cityscape', night)
  const cobble = groundMaterial(highResolutionGround)
  return {
    elevationMaterials: elevationArtwork('cityscape', cobble, detail.elevation, night),
    highResolutionGround,
    road: cityRoads[night ? 'night' : 'day'],
    water: detail.water,
    bridge: detail.bridge,
    sand: tint(detail.elevation, night ? 'rgba(87,104,109,0.24)' : 'rgba(185,190,180,0.20)'),
    patches: [],
    organicGround: { theme: 'cityscape', patch: detail.patch },
    terrainPalette: CITY_TERRAIN_ART[night ? 'night' : 'day'],
  }
}

function buildKids(night: boolean, kidsGround: HTMLImageElement, kidsPolish: HTMLImageElement, kidsRoads: ReturnType<typeof roadAtlas>): EnvironmentBitmapArt {
  const detail = polish(kidsPolish, night)
  // The new source is already royal blue; preserve its original fiber detail.
  const highResolutionGround = groundArtwork(kidsGround, 'kids-room', night)
  const ground = groundMaterial(highResolutionGround)
  return {
    elevationMaterials: elevationArtwork('kids-room', ground, detail.elevation, night),
    highResolutionGround,
    road: kidsRoads[night ? 'night' : 'day'],
    water: detail.water,
    bridge: detail.bridge,
    sand: tint(ground, night ? 'rgba(15,37,71,0.52)' : 'rgba(26,77,139,0.40)'),
    patches: [],
    organicGround: { theme: 'kids-room', patch: detail.patch },
    terrainPalette: KIDS_ROOM_TERRAIN_ART[night ? 'night' : 'day'],
  }
}

function loadSnowArt(snow: HTMLImageElement, snowGround: HTMLImageElement): void {
  if (snowGround.naturalWidth !== 1024 || snowGround.naturalHeight !== 1024) throw new Error('Unexpected snow ground dimensions')
  snowGroundArtwork = { day: extract(snowGround, 1024, 0, 0, false), night: extract(snowGround, 1024, 0, 0, true) }
  if (snow.naturalWidth !== 512 || snow.naturalHeight !== 512) throw new Error('Unexpected snow atlas dimensions')
  snowArtwork = snow
}

export function loadEnvironmentBitmapArt(): Promise<void> {
  loading ??= Promise.all([
    loadImage(materialsUrl), loadImage(patchesUrl), loadImage(daylightUrl), loadImage(shouldersUrl),
    loadImage(meadowGroundUrl), loadImage(desertGroundUrl), loadImage(cityGroundUrl), loadImage(kidsGroundUrl),
    loadImage(meadowRoadUrl), loadImage(desertRoadUrl), loadImage(cityRoadUrl), loadImage(kidsRoadUrl),
    loadImage(meadowPolishUrl), loadImage(desertPolishUrl), loadImage(cityPolishUrl), loadImage(kidsPolishUrl), loadImage(snowUrl), loadImage(snowGroundUrl),
  ]).then(([materials, patches, light, shoulders, meadowGround, desertGround, cityGround, kidsGround,
    meadowRoad, desertRoad, cityRoad, kidsRoad, meadowPolish, desertPolish, cityPolish, kidsPolish, snow, snowGround]) => {
    loadSnowArt(snow, snowGround)
    for (const [name, image] of [['Meadow', meadowGround], ['Desert', desertGround], ['Cityscape', cityGround], ['Kids’ Room', kidsGround]] as const) {
      if (image.naturalWidth !== GROUND_ART_SIZE || image.naturalHeight !== GROUND_ART_SIZE) {
        throw new Error(`Unexpected ${name} ground artwork dimensions`)
      }
    }
    if (materials.naturalWidth !== 192 || materials.naturalHeight !== 192 ||
      patches.naturalWidth !== 128 || patches.naturalHeight !== 128) {
      throw new Error('Unexpected Meadow artwork atlas dimensions')
    }
    for (const image of [meadowPolish, desertPolish, cityPolish, kidsPolish]) {
      validatePolishAtlas(image.naturalWidth, image.naturalHeight)
    }
    const meadowRoads = roadAtlas(meadowRoad, 'grass')
    const desertRoads = roadAtlas(desertRoad, 'desert')
    const cityRoads = roadAtlas(cityRoad, 'cityscape')
    const kidsRoads = roadAtlas(kidsRoad, 'kids-room')
    const build = (night: boolean): MeadowBitmapArt => {
      const highResolutionGround = groundArtwork(meadowGround, 'grass', night)
      const ground = groundMaterial(highResolutionGround)
      const detail = polish(meadowPolish, night)
      return {
        highResolutionGround,
        road: meadowRoads[night ? 'night' : 'day'],
        elevationMaterials: elevationArtwork('grass', ground, detail.elevation, night),
        terrainPalette: MEADOW_TERRAIN_ART[night ? 'night' : 'day'],
        water: detail.water,
        bridge: detail.bridge,
        patches: [extract(patches, 64, 0, 0, night), extract(patches, 64, 1, 0, night), extract(patches, 64, 0, 1, night), detail.patch],
        tree: extract(patches, 64, 1, 1, night),
        sand: tint(extract(materials, 96, 0, 1, night), night ? 'rgba(107, 108, 79, 0.45)' : 'rgba(222, 198, 143, 0.48)'),
      }
    }
    kidsArtwork = {
      day: { ...buildKids(false, kidsGround, kidsPolish, kidsRoads), daylight: daylightArt('kids-room', light, shoulders) },
      night: buildKids(true, kidsGround, kidsPolish, kidsRoads),
    }
    cityArtwork = {
      day: { ...buildCity(false, cityGround, cityPolish, cityRoads), daylight: daylightArt('cityscape', light, shoulders) },
      night: buildCity(true, cityGround, cityPolish, cityRoads),
    }
    artwork = {
      day: { ...build(false), daylight: daylightArt('grass', light, shoulders) },
      night: build(true),
    }
    desertArtwork = {
      day: { ...buildDesert(false, desertGround, desertPolish, desertRoads), daylight: daylightArt('desert', light, shoulders) },
      night: buildDesert(true, desertGround, desertPolish, desertRoads),
    }
  })
  return loading
}

export function getMeadowBitmapArt(night: boolean): MeadowBitmapArt | undefined {
  return artwork?.[night ? 'night' : 'day']
}

export function getEnvironmentBitmapArt(environment: TrackEnvironmentId, night: boolean): EnvironmentBitmapArt | undefined {
  if (environment === 'grass') return getMeadowBitmapArt(night)
  if (environment === 'desert') return desertArtwork?.[night ? 'night' : 'day']
  if (environment === 'cityscape') return cityArtwork?.[night ? 'night' : 'day']
  if (environment === 'kids-room') return kidsArtwork?.[night ? 'night' : 'day']
  return undefined
}

/** Same base repeat phase in every world tile; variation lives in the
 * transparent bitmap and procedural patch placements. Art stays inside the
 * central tile, leaving its old padding
 * transparent so adjacent world tiles cannot cover one another. */
export function paintBitmapGround(context: CanvasRenderingContext2D, art: EnvironmentBitmapArt, variant: number, padding: number, overlayOnly = false): void {
  if (!overlayOnly) {
    const ground = elevationMaterialForLevel(art.elevationMaterials, 0).plateau
    context.drawImage(ground, padding, padding, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
  }
  if (art.organicGround) {
    paintOrganicGround(context, art.organicGround.theme, variant, art.organicGround.patch, padding)
  }
  const random = createGroundTileRandom(variant, 0x5c3a)
  for (const patch of art.patches) {
    const size = 55 + random() * 35
    const x = padding + size / 2 + random() * (GROUND_TILE_SIZE - size)
    const y = padding + size / 2 + random() * (GROUND_TILE_SIZE - size)
    context.save()
    context.translate(x, y)
    context.rotate(random() * Math.PI * 2)
    context.globalAlpha = .22
    context.drawImage(patch, -size / 2, -size / 2, size, size)
    context.restore()
  }
  if (art.daylight) lightGround(context, art.daylight, variant, padding)
}
