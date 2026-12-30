import type { DistrictStrips } from './districtRoadPaint'
import * as terrainArt from './bakedTerrainArt'
import { environmentPaintMaterial, loadCityPaintMaterials, loadDesertPaintMaterials, loadGrassPaintMaterials, loadKidsRoomPaintMaterials } from './grassPaintMaterials'
import daylightUrl from '@/assets/environments/daylight.webp?url&no-inline'
import { daylightArt, lightGround, validateDaylightSheets, type DaylightArt } from './daylightArt'
import type { SurfaceId } from '@/domain/model'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { CITY_TERRAIN_ART, DESERT_TERRAIN_ART, KIDS_ROOM_TERRAIN_ART, MEADOW_TERRAIN_ART, type BitmapTerrainPalette } from './bitmapTerrainPalette'
import meadowGroundUrl from '@/assets/environments/meadow/ground.webp?url&no-inline'
import desertGroundUrl from '@/assets/environments/desert/ground.webp?url&no-inline'
import cityGroundUrl from '@/assets/environments/cityscape/ground.webp?url&no-inline'
import kidsGroundUrl from '@/assets/environments/kids-room/ground.webp?url&no-inline'
import meadowRoadUrl from '@/assets/environments/meadow/roads.webp?url&no-inline'
import desertRoadUrl from '@/assets/environments/desert/roads.webp?url&no-inline'
import cityRoadUrl from '@/assets/environments/cityscape/roads.webp?url&no-inline'
import kidsRoadUrl from '@/assets/environments/kids-room/roads.webp?url&no-inline'
import { drawSummitTile, MATERIAL_CELLS, MATERIAL_SIZE, MEADOW_WATER_SIZE, type MaterialSheet, validateMeadowWaterDimensions, validatePolishAtlas } from './environmentPolishAtlas'
import { createGroundTileRandom, GROUND_TILE_SIZE } from './groundTexture'
import { buildRoadTextureStrip, ROAD_TEXTURE_VARIANTS, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_SURFACES, validateRoadAtlasDimensions } from './roadTextureVariants'
import { finishRoadMaterial, gradeDayGround } from './daylightMaterials'
import { applyAsphaltWear } from './asphaltWear'
import { paintOrganicGround, type OrganicGroundTheme } from './organicGroundDetails'
import { createElevationMaterials, elevationMaterialForLevel, type ElevationMaterials } from './elevationMaterials'
import { hillMaterialsForEnvironment, kidsRoomHillMaterials, type KidsRoomHillSwatches } from './hillMaterialProfiles'
import { bakeBookTableArt } from './kidsRoom/bookTable'
import { NIGHT_LIGHTING } from '../nightLighting'
import { TERRAIN_MATERIAL_REFERENCES } from './terrainMaterialReferences'

export const GROUND_ART_SIZE = 1024

export interface EnvironmentBitmapArt {
  readonly daylight?: DaylightArt | undefined
  readonly highResolutionGround?: HTMLCanvasElement
  readonly districtStrips?: () => DistrictStrips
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

type LightingPair<T> = Readonly<Record<'day' | 'night', T>>
type EnvironmentArtwork = {
  readonly [K in TrackEnvironmentId]: LightingPair<K extends 'grass' ? MeadowBitmapArt : EnvironmentBitmapArt>
}

function lightingPair<T>(build: (night: boolean) => T): LightingPair<T> {
  let day: T | undefined
  let night: T | undefined
  return {
    get day() { day ??= build(false); return day },
    get night() { night ??= build(true); return night },
  }
}

let artwork: EnvironmentArtwork | undefined
let loading: Promise<void> | undefined
let snowArtwork: HTMLImageElement | undefined
let snowGroundArtwork: LightingPair<HTMLCanvasElement> | undefined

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

export function createArtCanvas(width: number, height = width, options?: CanvasRenderingContext2DSettings): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', options)
  if (!context) throw new Error('Canvas 2D is unavailable for Meadow artwork')
  return { canvas, context }
}

function extract(image: HTMLImageElement, size: number, column: number, row: number, shade?: string): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(size)
  context.drawImage(image, column * size, row * size, size, size, 0, 0, size, size)
  if (shade) {
    context.globalCompositeOperation = 'source-atop'
    context.fillStyle = shade
    context.fillRect(0, 0, size, size)
  }
  return canvas
}

function groundArtwork(image: HTMLImageElement, environment: TrackEnvironmentId, night: boolean): HTMLCanvasElement {
  const canvas = extract(image, GROUND_ART_SIZE, 0, 0, night ? NIGHT_LIGHTING[environment].groundTint : undefined)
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

type TerrainDetail = Readonly<Record<MaterialSheet, HTMLCanvasElement>>

function elevationArtwork(
  environment: Exclude<TrackEnvironmentId, 'kids-room'>, ground: HTMLCanvasElement, detail: TerrainDetail, night: boolean,
): ElevationMaterials<HTMLCanvasElement> {
  const terrain = { grass: MEADOW_TERRAIN_ART, desert: DESERT_TERRAIN_ART, cityscape: CITY_TERRAIN_ART }
  const swatches = { ground, face: detail.slope, summit: detail.summit }
  const { raised } = terrain[environment][night ? 'night' : 'day']
  return createElevationMaterials(ground, ...hillMaterialsForEnvironment(environment, swatches, raised, night))
}

/** Bake once per requested environment and surface. The ground source scale remains independent. */
function roadStrip(source: HTMLCanvasElement, environment: TrackEnvironmentId, surface: SurfaceId): HTMLCanvasElement {
  const sourceContext = source.getContext('2d')
  if (!sourceContext) throw new Error('Canvas 2D is unavailable for road artwork')
  const size = source.width
  const { canvas, context } = createArtCanvas(size, size * ROAD_TEXTURE_VARIANTS)
  const pixels = sourceContext.getImageData(0, 0, size, size)
  const strip = context.createImageData(canvas.width, canvas.height)
  buildRoadTextureStrip(pixels.data, size, strip.data)
  if (surface === 'street' && environment !== 'kids-room') applyAsphaltWear(strip.data, strip.width, strip.height)
  context.putImageData(strip, 0, 0)
  finishRoadMaterial(context, environment, surface)
  return canvas
}

// The asphalt paint can contain entire parking bays. Use the unmarked race
// strip for loading traffic, keeping its worn wheel paths and seamless ends.
function industrialStreet(street: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = street
  const { canvas, context } = createArtCanvas(width, height)
  context.drawImage(street, 0, 0)
  context.globalCompositeOperation = 'soft-light'
  context.drawImage(environmentPaintMaterial(0, false, 'cityscape'), 0, 0, width, height)
  context.globalCompositeOperation = 'source-over'
  context.fillStyle = 'rgba(126,88,53,.24)'
  context.fillRect(0, 0, width, height)
  return canvas
}

function cityStreetMaterials(stone: HTMLImageElement, roads: EnvironmentBitmapArt['road']) {
  let day: DistrictStrips | undefined
  let night: DistrictStrips | undefined
  const swatch = (source: HTMLImageElement | HTMLCanvasElement, color: string) => {
    const { canvas, context } = createArtCanvas(ROAD_TEXTURE_SIZE)
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    context.fillStyle = color
    context.fillRect(0, 0, canvas.width, canvas.height)
    return roadStrip(canvas, 'cityscape', 'street')
  }
  const daytime = () => day ??= {
    stone: swatch(stone, 'rgba(26,27,31,.12)'),
    commercial: swatch(environmentPaintMaterial(0, false, 'cityscape'), 'rgba(19,36,55,.62)'),
    docks: industrialStreet(roads.street),
  }
  const shade = (source: HTMLCanvasElement) => tint(source, NIGHT_LIGHTING.cityscape.roadTint)
  return {
    day: daytime,
    night: () => night ??= { stone: shade(daytime().stone), commercial: shade(daytime().commercial), docks: shade(daytime().docks) },
  }
}

function roadSurfaces(build: (surface: SurfaceId) => HTMLCanvasElement): EnvironmentBitmapArt['road'] {
  let street: HTMLCanvasElement | undefined
  let dirt: HTMLCanvasElement | undefined
  let ice: HTMLCanvasElement | undefined
  return {
    get street() { street ??= build('street'); return street },
    get dirt() { dirt ??= build('dirt'); return dirt },
    get ice() { ice ??= build('ice'); return ice },
  }
}

function roadAtlas(image: HTMLImageElement, environment: TrackEnvironmentId): LightingPair<EnvironmentBitmapArt['road']> {
  validateRoadAtlasDimensions(image.naturalWidth, image.naturalHeight)
  const day = roadSurfaces(surface => roadStrip(extract(image, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_SURFACES.indexOf(surface), 0), environment, surface))
  // Bake the costly three-variant strip only once per surface. Night
  // lighting is a single color pass over the same finished strip.
  return { day, night: roadSurfaces(surface => tint(day[surface], NIGHT_LIGHTING[environment].roadTint)) }
}

async function loadMaterial(kind: MaterialSheet, url: string): Promise<HTMLImageElement> {
  const image = await loadImage(url)
  validatePolishAtlas(kind, image.naturalWidth, image.naturalHeight)
  return image
}

function summitTile(image: HTMLImageElement, environment: TrackEnvironmentId): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(MATERIAL_SIZE.summit)
  drawSummitTile(context, image, environment)
  return canvas
}

async function loadTerrainSheets() {
  const [water, meadowWaterImage, slope, summit, bridge, patch] = await Promise.all([
    loadMaterial('water', terrainArt.water), loadImage(terrainArt.meadowWater), loadMaterial('slope', terrainArt.slopes), loadMaterial('summit', terrainArt.summits),
    loadMaterial('bridge', terrainArt.bridges), loadMaterial('patch', terrainArt.groundPatches),
  ])
  validateMeadowWaterDimensions(meadowWaterImage.naturalWidth, meadowWaterImage.naturalHeight)
  const waterSheets = { water, meadowWater: meadowWaterImage }
  const sheets = { slope, bridge, patch }
  return (environment: TrackEnvironmentId): TerrainDetail => {
    const [x, y] = MATERIAL_CELLS[environment]
    const cell = (kind: keyof typeof sheets) => extract(sheets[kind], MATERIAL_SIZE[kind], x, y)
    const { sheet, cell: [waterX, waterY] } = TERRAIN_MATERIAL_REFERENCES[environment].water
    const waterSize = sheet === 'meadowWater' ? MEADOW_WATER_SIZE : MATERIAL_SIZE.water
    return {
      water: extract(waterSheets[sheet], waterSize, waterX, waterY),
      slope: cell('slope'), summit: summitTile(summit, environment), bridge: cell('bridge'), patch: cell('patch'),
    }
  }
}

/** The large water and hill sources are shared. Their night shade is baked
 * directly into terrain tiles, leaving only the two small cutouts to tint. */
function litTerrain(detail: TerrainDetail, environment: TrackEnvironmentId, night: boolean): TerrainDetail {
  if (!night) return detail
  const shade = NIGHT_LIGHTING[environment].structureTint
  return { ...detail, bridge: tint(detail.bridge, shade), patch: tint(detail.patch, shade) }
}

function buildDesert(night: boolean, desertGround: HTMLImageElement, desertPolish: TerrainDetail, desertRoads: ReturnType<typeof roadAtlas>): EnvironmentBitmapArt {
  const detail = litTerrain(desertPolish, 'desert', night)
  const highResolutionGround = groundArtwork(desertGround, 'desert', night)
  const ground = groundMaterial(highResolutionGround)
  return {
    elevationMaterials: elevationArtwork('desert', ground, detail, night),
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

function buildCity(night: boolean, cityGround: HTMLImageElement, cityPolish: TerrainDetail, cityRoads: ReturnType<typeof roadAtlas>): EnvironmentBitmapArt {
  const detail = litTerrain(cityPolish, 'cityscape', night)
  const highResolutionGround = groundArtwork(cityGround, 'cityscape', night)
  const cobble = groundMaterial(highResolutionGround)
  return {
    elevationMaterials: elevationArtwork('cityscape', cobble, detail, night),
    highResolutionGround,
    road: cityRoads[night ? 'night' : 'day'],
    water: detail.water,
    bridge: detail.bridge,
    sand: tint(cobble, night ? 'rgba(87,104,109,0.24)' : 'rgba(185,190,180,0.20)'),
    patches: [],
    organicGround: { theme: 'cityscape', patch: detail.patch },
    terrainPalette: CITY_TERRAIN_ART[night ? 'night' : 'day'],
  }
}

function buildKids(
  night: boolean, kidsGround: HTMLImageElement, kidsPolish: TerrainDetail, kidsRoads: ReturnType<typeof roadAtlas>,
  bookTable: KidsRoomHillSwatches<HTMLCanvasElement>,
): EnvironmentBitmapArt {
  const detail = litTerrain(kidsPolish, 'kids-room', night)
  // The new source is already royal blue; preserve its original fiber detail.
  const highResolutionGround = groundArtwork(kidsGround, 'kids-room', night)
  const ground = groundMaterial(highResolutionGround)
  const terrainPalette = KIDS_ROOM_TERRAIN_ART[night ? 'night' : 'day']
  return {
    elevationMaterials: createElevationMaterials(ground, ...kidsRoomHillMaterials(bookTable, terrainPalette.raised, night)),
    highResolutionGround,
    road: kidsRoads[night ? 'night' : 'day'],
    water: detail.water,
    bridge: detail.bridge,
    sand: tint(ground, night ? 'rgba(15,37,71,0.52)' : 'rgba(26,77,139,0.40)'),
    patches: [],
    organicGround: { theme: 'kids-room', patch: detail.patch },
    terrainPalette,
  }
}

function loadSnowArt(snow: HTMLImageElement, snowGround: HTMLImageElement): void {
  if (snowGround.naturalWidth !== GROUND_ART_SIZE || snowGround.naturalHeight !== GROUND_ART_SIZE) throw new Error('Unexpected snow ground dimensions')
  if (snow.naturalWidth !== 512 || snow.naturalHeight !== 512) throw new Error('Unexpected snow atlas dimensions')
  snowGroundArtwork = lightingPair(night => extract(snowGround, GROUND_ART_SIZE, 0, 0, night ? 'rgba(8, 24, 39, 0.54)' : undefined))
  snowArtwork = snow
}

/** Both lighting modes share water, hills and the original bridge and patch cutouts. */
function themeArtwork<T extends EnvironmentBitmapArt>(
  environment: TrackEnvironmentId, terrain: (id: TrackEnvironmentId) => TerrainDetail,
  light: HTMLImageElement, shoulders: HTMLImageElement, build: (night: boolean, detail: TerrainDetail) => T,
): LightingPair<T> {
  let detail: TerrainDetail | undefined
  return lightingPair(night => {
    detail ??= terrain(environment)
    const art = build(night, detail)
    return night ? art : { ...art, daylight: daylightArt(environment, light, shoulders) }
  })
}

/** Retain validated image sources for offline switches. Defer canvas production
 * to the selected theme; direct editor and flyover reads use the same cache. */
export function loadEnvironmentBitmapArt(): Promise<void> {
  loading ??= Promise.all([
    loadImage(terrainArt.materials), loadImage(terrainArt.patches), loadImage(daylightUrl), loadImage(terrainArt.shoulders),
    loadImage(meadowGroundUrl), loadImage(desertGroundUrl), loadImage(cityGroundUrl), loadImage(kidsGroundUrl),
    loadImage(meadowRoadUrl), loadImage(desertRoadUrl), loadImage(cityRoadUrl), loadImage(kidsRoadUrl),
    loadTerrainSheets(), loadImage(terrainArt.snow), loadImage(terrainArt.snowGround), loadImage(terrainArt.setts),
    loadGrassPaintMaterials(loadImage), loadCityPaintMaterials(loadImage), loadDesertPaintMaterials(loadImage), loadKidsRoomPaintMaterials(loadImage),
  ]).then(([materials, patches, light, shoulders, meadowGround, desertGround, cityGround, kidsGround,
    meadowRoad, desertRoad, cityRoad, kidsRoad, terrain, snow, snowGround, stone]) => {
    validateDaylightSheets(light, shoulders)
    for (const [name, image] of [['Meadow', meadowGround], ['Desert', desertGround], ['Cityscape', cityGround], ['Kids’ Room', kidsGround]] as const) {
      if (image.naturalWidth !== GROUND_ART_SIZE || image.naturalHeight !== GROUND_ART_SIZE) {
        throw new Error(`Unexpected ${name} ground artwork dimensions`)
      }
    }
    if (materials.naturalWidth !== 192 || materials.naturalHeight !== 192 ||
      patches.naturalWidth !== 128 || patches.naturalHeight !== 128) {
      throw new Error('Unexpected Meadow artwork atlas dimensions')
    }
    const meadowRoads = roadAtlas(meadowRoad, 'grass')
    const desertRoads = roadAtlas(desertRoad, 'desert')
    if (stone.naturalWidth !== ROAD_TEXTURE_SIZE || stone.naturalHeight !== ROAD_TEXTURE_SIZE) throw new Error('Unexpected sett texture size')
    const cityRoads = roadAtlas(cityRoad, 'cityscape')
    const districts = cityStreetMaterials(stone, cityRoads.day)
    const kidsRoads = roadAtlas(kidsRoad, 'kids-room')
    loadSnowArt(snow, snowGround)
    const build = (night: boolean, meadowPolish: TerrainDetail): MeadowBitmapArt => {
      const highResolutionGround = groundArtwork(meadowGround, 'grass', night)
      const ground = groundMaterial(highResolutionGround)
      const detail = litTerrain(meadowPolish, 'grass', night)
      const shade = night ? NIGHT_LIGHTING.grass.structureTint : undefined
      return {
        highResolutionGround,
        road: meadowRoads[night ? 'night' : 'day'],
        elevationMaterials: elevationArtwork('grass', ground, detail, night),
        terrainPalette: MEADOW_TERRAIN_ART[night ? 'night' : 'day'],
        water: detail.water,
        bridge: detail.bridge,
        patches: [extract(patches, 64, 0, 0, shade), extract(patches, 64, 1, 0, shade), extract(patches, 64, 0, 1, shade), detail.patch],
        tree: extract(patches, 64, 1, 1, shade),
        sand: tint(extract(materials, 96, 0, 1, shade), night ? 'rgba(107, 108, 79, 0.45)' : 'rgba(222, 198, 143, 0.48)'),
      }
    }
    // The hill painter applies the existing night shade to these swatches.
    let bookTable: KidsRoomHillSwatches<HTMLCanvasElement> | undefined
    artwork = {
      grass: themeArtwork('grass', terrain, light, shoulders, build),
      desert: themeArtwork('desert', terrain, light, shoulders, (night, detail) => buildDesert(night, desertGround, detail, desertRoads)),
      cityscape: themeArtwork('cityscape', terrain, light, shoulders, (night, detail) => ({
        ...buildCity(night, cityGround, detail, cityRoads), districtStrips: districts[night ? 'night' : 'day'],
      })),
      'kids-room': themeArtwork('kids-room', terrain, light, shoulders, (night, detail) => {
        bookTable ??= bakeBookTableArt(createArtCanvas, environmentPaintMaterial(0, false, 'kids-room'))
        return buildKids(night, kidsGround, detail, kidsRoads, bookTable)
      }),
    }
  })
  return loading
}

export function getMeadowBitmapArt(night: boolean): MeadowBitmapArt | undefined {
  return artwork?.grass[night ? 'night' : 'day']
}

export function getEnvironmentBitmapArt(environment: TrackEnvironmentId, night: boolean): EnvironmentBitmapArt | undefined {
  return artwork?.[environment]?.[night ? 'night' : 'day']
}

/** One road strip per step, so an interrupted preview never repeats a pixel
 * pass when startup, setup or the live race takes over the same materials. */
export function* prepareEnvironmentBitmapArt(
  environment: TrackEnvironmentId, night: boolean, surface: SurfaceWeathering = 'none',
): Generator<void, void, void> {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) return
  yield
  for (const kind of ROAD_TEXTURE_SURFACES) {
    void art.road[kind]
    yield
  }
  if (surface === 'snow') {
    getSnowGroundArt(night)
    yield
  }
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
