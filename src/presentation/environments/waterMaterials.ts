import { winterShoreWriter } from './winterShore'
import { clamp } from '@/domain/geometry/math'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { colorFromHex, type BitmapTerrainPalette, type ShorelineDetailColors } from './bitmapTerrainPalette'
import { createGroundTileRandom, GROUND_TILE_SIZE, type GroundTile } from './groundTexture'
import { paintHarborOilSlicks } from './harborOilSlicks'
import { harborQuayFittings, paintHarborCleats, paintHarborFenders, type QuayFitting } from './harborQuay'
import { createArtCanvas, type EnvironmentBitmapArt } from './meadowBitmapArt'
import { builtRimWriter, paintShorelineDetails } from './shorelineDetails'
import { shorelineVariation } from './shorelineMaterials'
import { type BankSegment, type TerrainBitmapItem, WATER_BANK_RADIUS, WATER_SHALLOW_RADIUS, appendTriangle, repeatPattern } from './terrainBitmapPrimitives'

const FIELD_STEP = 2
// Include the bilinear interpolation neighbors on both sides of a tile seam.
const FIELD_INSET = FIELD_STEP
const FIELD_SIZE = (GROUND_TILE_SIZE + 2 * FIELD_INSET) / FIELD_STEP
const FIELD_WORLD_SIZE = FIELD_SIZE * FIELD_STEP
const FIELD_RADIUS_SQUARED = WATER_SHALLOW_RADIUS ** 2
const GLINT = {
  cellSize: 48, halfWidth: 1.25, maxAngle: 0.17, density: 0.63,
  minimumScale: 0.55, columnSalt: 73_856_093, rowSalt: 19_349_663, salt: 0x167a95,
}
const UNIT_DIAMETER = 2
const SHALLOW = {
  colorMidpoint: 0.43,
  minContactStrength: 0.4,
  natural: { widthVariation: 0.46, contactWidth: 1.8, contactWidthVariation: 2.8, edgeOpacity: 0.78 },
  built: { widthVariation: 0.75, contactWidth: 3.4, contactWidthVariation: 0, edgeOpacity: 0 },
}
const SUBMERGED_SAND_OPACITY = 0.18
const WATER_WORLD_UNIT_PER_TEXEL = .5
const SWELL = { angle: 0.37, size: 0.76 }
const SWELL_COS = Math.cos(SWELL.angle) * SWELL.size
const SWELL_SIN = Math.sin(SWELL.angle) * SWELL.size

type WaterArt = Pick<EnvironmentBitmapArt, 'terrainPalette' | 'sand' | 'water'>
type WaterFaces = readonly Extract<TerrainBitmapItem, { kind: 'water' }>[]
type Color = readonly [number, number, number]
type FieldOrigin = { readonly x: number; readonly y: number }
interface ShoreWeather {
  readonly snow: boolean
  readonly night: boolean
}
interface ShoreFinish extends ShoreWeather {
  readonly environment: TrackEnvironmentId
}
const FROST_STONE = {
  grass: {
    day: ['#53616a91', '#a1aaae', '#c7d3d5'],
    night: ['#2537449e', '#647583', '#899ba8'],
  },
  desert: {
    day: ['#67585391', '#b09b90', '#d3c4b9'],
    night: ['#45383b9e', '#787075', '#a1969c'],
  },
} as const satisfies Record<'grass' | 'desert', Record<'day' | 'night', ShorelineDetailColors['stone']>>

const fieldOrigin = (tile: Pick<GroundTile, 'x' | 'y'>): FieldOrigin => ({
  x: tile.x * GROUND_TILE_SIZE - FIELD_INSET,
  y: tile.y * GROUND_TILE_SIZE - FIELD_INSET,
})

function updateShoreDistance(field: Float32Array, { start, end }: BankSegment, origin: FieldOrigin, along?: Float32Array): void {
  const x0 = (start.x - origin.x) / FIELD_STEP - 0.5
  const y0 = (start.y - origin.y) / FIELD_STEP - 0.5
  const x1 = (end.x - origin.x) / FIELD_STEP - 0.5
  const y1 = (end.y - origin.y) / FIELD_STEP - 0.5
  const radius = WATER_SHALLOW_RADIUS / FIELD_STEP
  const left = Math.max(0, Math.ceil(Math.min(x0, x1) - radius))
  const right = Math.min(FIELD_SIZE - 1, Math.floor(Math.max(x0, x1) + radius))
  const top = Math.max(0, Math.ceil(Math.min(y0, y1) - radius))
  const bottom = Math.min(FIELD_SIZE - 1, Math.floor(Math.max(y0, y1) + radius))
  const dx = x1 - x0, dy = y1 - y0
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return
  const length = Math.sqrt(lengthSquared)
  const axisOrigin = (start.x * dx + start.y * dy) / length
  const axisScale = FIELD_STEP / length

  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const offset = row * FIELD_SIZE + column
      const x = column - x0, y = row - y0
      const dot = x * dx + y * dy
      const t = clamp(dot / lengthSquared, 0, 1)
      const distanceSquared = ((x - t * dx) ** 2 + (y - t * dy) ** 2) * FIELD_STEP ** 2
      if (distanceSquared >= (field[offset] ?? FIELD_RADIUS_SQUARED)) continue
      field[offset] = distanceSquared
      if (along) along[offset] = axisOrigin + dot * axisScale
    }
  }
}

/** Distance to the closest indexed shore, sampled on a fixed world grid.
 * Both shores of a channel and the shores of land holes participate equally. */
export function waterShoreDistanceField(segments: readonly BankSegment[], tile: Pick<GroundTile, 'x' | 'y'>, along?: Float32Array): Float32Array {
  const field = new Float32Array(FIELD_SIZE ** 2).fill(FIELD_RADIUS_SQUARED)
  const origin = fieldOrigin(tile)
  for (const segment of segments) updateShoreDistance(field, segment, origin, along)
  return field
}

function smoothUnit(value: number): number {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

function mixPixel(data: Uint8ClampedArray, offset: number, from: Color, to: Color, mix: number): void {
  data[offset] = from[0] + (to[0] - from[0]) * mix
  data[offset + 1] = from[1] + (to[1] - from[1]) * mix
  data[offset + 2] = from[2] + (to[2] - from[2]) * mix
}

type ShorePixel = (offset: number, distance: number, variation: number, x: number, y: number) => void

function bankPixels(data: Uint8ClampedArray, palette: BitmapTerrainPalette): ShorePixel {
  const dry = colorFromHex(palette.outerBank)
  const wet = colorFromHex(palette.wetBank)
  const radius = WATER_BANK_RADIUS * (palette.bankScale ?? 1)
  const natural = Boolean(palette.shoreDetails)
  return (offset, distance, variation) => {
    const falloff = distance / (radius * (1 - palette.shore.variation * variation))
    const breakup = natural ? 1 - variation * 0.38 : 1
    const moisture = (1 - smoothUnit(falloff * (1.55 + variation))) * breakup
    mixPixel(data, offset, dry, wet, moisture)
    data[offset + 3] = 255 * palette.shore.bankOpacity * (1 - smoothUnit(falloff)) * breakup
  }
}

export function waterShallowWriter(data: Uint8ClampedArray, palette: BitmapTerrainPalette): ShorePixel {
  const [deepHex, midHex, paleHex] = palette.shallow
  const deep = colorFromHex(deepHex)
  const mid = colorFromHex(midHex)
  const pale = colorFromHex(paleHex)
  const edge = colorFromHex(palette.waterEdge ?? palette.contact)
  const radius = WATER_SHALLOW_RADIUS * (palette.shallowScale ?? 1)
  const natural = Boolean(palette.shoreDetails)
  const finish = natural ? SHALLOW.natural : SHALLOW.built
  const widthVariation = palette.shore.variation * finish.widthVariation
  const { colorMidpoint, minContactStrength } = SHALLOW
  return (offset, distance, variation) => {
    const depth = distance / (radius * (1 - widthVariation * variation))
    const contactWidth = finish.contactWidth + finish.contactWidthVariation * variation
    const near = 1 - smoothUnit(distance / contactWidth)
    if (depth > colorMidpoint) mixPixel(data, offset, mid, deep, smoothUnit((depth - colorMidpoint) / (1 - colorMidpoint)))
    else mixPixel(data, offset, pale, mid, smoothUnit(depth / colorMidpoint))
    const contact = palette.shore.contact * near * (minContactStrength + variation * (1 - minContactStrength))
    data[offset] = (data[offset] ?? 0) * (1 - contact) + edge[0] * contact
    data[offset + 1] = (data[offset + 1] ?? 0) * (1 - contact) + edge[1] * contact
    data[offset + 2] = (data[offset + 2] ?? 0) * (1 - contact) + edge[2] * contact
    const shelf = palette.shore.shallowOpacity * (1 - smoothUnit(depth))
    // The broad shelf fades into open water, while a narrow wet contact
    // gives the submerged bank a darker edge.
    const opacity = natural ? shelf + (finish.edgeOpacity - shelf) * near : shelf
    data[offset + 3] = 255 * opacity
  }
}

function paintFieldPixels(field: Float32Array, origin: FieldOrigin, image: ImageData, write: ShorePixel): void {
  image.data.fill(0)
  for (let i = 0; i < field.length; i++) {
    const squared = field[i] ?? FIELD_RADIUS_SQUARED
    if (squared >= FIELD_RADIUS_SQUARED) continue
    const x = origin.x + ((i % FIELD_SIZE) + 0.5) * FIELD_STEP
    const y = origin.y + (Math.floor(i / FIELD_SIZE) + 0.5) * FIELD_STEP
    write(i * 4, Math.sqrt(squared), shorelineVariation(x, y), x, y)
  }
}

function createShoreCanvas() {
  const art = createArtCanvas(FIELD_SIZE)
  return { ...art, image: art.context.createImageData(FIELD_SIZE, FIELD_SIZE) }
}

let shoreCanvas: ReturnType<typeof createShoreCanvas> | undefined

function getShoreCanvas(): ReturnType<typeof createShoreCanvas> {
  shoreCanvas ??= createShoreCanvas()
  return shoreCanvas
}

function drawShoreMask(target: CanvasRenderingContext2D, canvas: HTMLCanvasElement, origin: FieldOrigin): void {
  // The padded field supplies one sample across each edge for bilinear blending.
  target.save()
  target.imageSmoothingQuality = 'low'
  target.drawImage(canvas, origin.x, origin.y, FIELD_WORLD_SIZE, FIELD_WORLD_SIZE)
  target.restore()
}

function paintTexturedBank(target: CanvasRenderingContext2D, field: Float32Array, origin: FieldOrigin, art: WaterArt): void {
  const bank = getShoreCanvas()
  paintFieldPixels(field, origin, bank.image, bankPixels(bank.image.data, art.terrainPalette))
  bank.context.putImageData(bank.image, 0, 0)
  textureShoreMask(bank.context, origin, art.sand, art.terrainPalette.shore.bankTexture)
  drawShoreMask(target, bank.canvas, origin)
}

function textureShoreMask(context: CanvasRenderingContext2D, origin: FieldOrigin, sand: HTMLCanvasElement, opacity: number): void {
  context.save()
  context.globalCompositeOperation = 'source-atop'
  context.globalAlpha = opacity
  context.scale(1 / FIELD_STEP, 1 / FIELD_STEP)
  context.translate(-origin.x, -origin.y)
  context.fillStyle = repeatPattern(context, sand)
  context.fillRect(origin.x, origin.y, FIELD_WORLD_SIZE, FIELD_WORLD_SIZE)
  context.restore()
}

function paintShallows(target: CanvasRenderingContext2D, field: Float32Array, origin: FieldOrigin, art: WaterArt, frozen: boolean): void {
  const { terrainPalette } = art
  const shallow = getShoreCanvas()
  paintFieldPixels(field, origin, shallow.image, frozen ? winterShoreWriter(shallow.image.data) : waterShallowWriter(shallow.image.data, terrainPalette))
  shallow.context.putImageData(shallow.image, 0, 0)
  if (!frozen && terrainPalette.shoreDetails) textureShoreMask(shallow.context, origin, art.sand, SUBMERGED_SAND_OPACITY)
  drawShoreMask(target, shallow.canvas, origin)
}

function paintBuiltRim(context: CanvasRenderingContext2D, field: Float32Array, tile: GroundTile, water: WaterFaces,
  { environment, night, snow, along, fittings }: ShoreFinish & { along: Float32Array; fittings: readonly QuayFitting[] }): void {
  const rim = getShoreCanvas()
  const write = builtRimWriter(rim.image.data, environment, { night, snow }, along)
  if (!write) return
  const origin = fieldOrigin(tile)
  paintFieldPixels(field, origin, rim.image, write)
  rim.context.putImageData(rim.image, 0, 0)
  context.save()
  if (environment === 'cityscape') clipHarborCoping(context, tile, water)
  drawShoreMask(context, rim.canvas, origin)
  if (fittings.length) paintHarborCleats(context, fittings, night)
  context.restore()
}

/** The coping ends at the exact hazard contour. The underwater contact
 * remains visible immediately below the steel lip. */
function clipHarborCoping(context: CanvasRenderingContext2D, tile: GroundTile, water: WaterFaces): void {
  context.beginPath()
  context.rect(tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
  for (const item of water) appendTriangle(context, item.triangle)
  context.clip('evenodd')
}

function paintGlint(context: CanvasRenderingContext2D, point: FieldOrigin & { angle: number }, length: number, opacity: number, color: string): void {
  context.save()
  context.translate(point.x, point.y)
  context.rotate(point.angle)
  context.scale(length, GLINT.halfWidth)
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, `${color}00`)
  context.fillStyle = gradient
  context.globalAlpha = opacity
  context.fillRect(-1, -1, UNIT_DIAMETER, UNIT_DIAMETER)
  context.restore()
}

function paintWaterGlints(context: CanvasRenderingContext2D, tile: GroundTile, palette: BitmapTerrainPalette): void {
  const worldLeft = tile.x * GROUND_TILE_SIZE
  const worldTop = tile.y * GROUND_TILE_SIZE
  const worldRight = worldLeft + GROUND_TILE_SIZE
  const worldBottom = worldTop + GROUND_TILE_SIZE
  const verticalPadding = palette.shore.glintLength * GLINT.maxAngle + GLINT.halfWidth
  const left = Math.floor((worldLeft - palette.shore.glintLength) / GLINT.cellSize)
  const top = Math.floor((worldTop - verticalPadding) / GLINT.cellSize)
  const right = Math.floor((worldRight + palette.shore.glintLength) / GLINT.cellSize)
  const bottom = Math.floor((worldBottom + verticalPadding) / GLINT.cellSize)
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const random = createGroundTileRandom(Math.imul(column, GLINT.columnSalt) ^ Math.imul(row, GLINT.rowSalt), GLINT.salt)
      if (random() > GLINT.density) continue
      const x = (column + random()) * GLINT.cellSize
      const y = (row + random()) * GLINT.cellSize
      const length = palette.shore.glintLength * (GLINT.minimumScale + random() * (1 - GLINT.minimumScale))
      if (x + length < worldLeft || x - length > worldRight || y + verticalPadding < worldTop || y - verticalPadding > worldBottom) continue
      const opacity = palette.glintOpacity * (GLINT.minimumScale + random() * (1 - GLINT.minimumScale))
      const angle = GLINT.maxAngle * (UNIT_DIAMETER * random() - 1)
      paintGlint(context, { x, y, angle }, length, opacity, palette.contact)
    }
  }
}

/** Bake the shore over the existing water mask. Water colors, ice and
 * reflections remain clipped to the original hazard triangles. */
export function paintWaterAndBanks(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], art: WaterArt, tile: GroundTile, weather: ShoreFinish): void {
  const banks = items.flatMap(item => item.kind === 'bank' ? [item.segment] : [])
  const water = items.filter(item => item.kind === 'water')
  const { shoreDetails } = art.terrainPalette
  const along = !shoreDetails && banks.length ? new Float32Array(FIELD_SIZE ** 2) : undefined
  const field = banks.length ? waterShoreDistanceField(banks, tile, along) : undefined
  const fittings = weather.environment === 'cityscape' ? harborQuayFittings(banks, tile) : []
  if (field && shoreDetails) paintTexturedBank(context, field, fieldOrigin(tile), art)
  if (water.length) paintWater(context, water, art, tile, { ...weather, field, fittings })

  if (shoreDetails) paintShorelineDetails(context, banks, tile, naturalShoreColors(shoreDetails, weather))
  else if (field && along) paintBuiltRim(context, field, tile, water, { ...weather, along, fittings })
}

function naturalShoreColors(colors: ShorelineDetailColors, { environment, snow, night }: ShoreFinish): ShorelineDetailColors {
  if (!snow) return colors
  const terrain = environment === 'desert' ? 'desert' : 'grass'
  return { stone: FROST_STONE[terrain][night ? 'night' : 'day'], frost: true }
}

/** Preserve two texels per world unit regardless of the material's repeat span. */
export function waterSurfacePattern(context: Pick<CanvasRenderingContext2D, 'createPattern'>, source: HTMLCanvasElement): CanvasPattern {
  const pattern = repeatPattern(context, source)
  pattern.setTransform({ a: WATER_WORLD_UNIT_PER_TEXEL, d: WATER_WORLD_UNIT_PER_TEXEL })
  return pattern
}

function paintWater(context: CanvasRenderingContext2D, water: WaterFaces, art: WaterArt, tile: GroundTile,
  { snow, night, field, fittings }: ShoreWeather & { field: Float32Array | undefined; fittings: readonly QuayFitting[] }): void {
  context.save()
  context.beginPath()
  for (const item of water) appendTriangle(context, item.triangle)
  paintWaterSurface(context, art, snow)
  context.clip()
  context.fillStyle = art.terrainPalette.deepGlaze
  context.fill()
  paintWaterFinish(context, tile, art, field, snow)
  if (snow && night) {
    context.fillStyle = 'rgba(3, 31, 74, .42)'
    context.fill()
  }
  if (fittings.length) paintHarborFenders(context, fittings, { night, snow })
  context.restore()
}

function paintWaterSurface(context: CanvasRenderingContext2D, art: WaterArt, frozen: boolean): void {
  context.fillStyle = waterSurfacePattern(context, art.water)
  context.fill()
  const { crossSwellOpacity } = art.terrainPalette
  if (frozen || !crossSwellOpacity) return
  // A second, world-aligned phase breaks the repeated bright patches in the
  // surface swatch using the same source and destination canvases.
  const swell = repeatPattern(context, art.water)
  swell.setTransform({ a: SWELL_COS, b: SWELL_SIN, c: -SWELL_SIN, d: SWELL_COS })
  context.save()
  context.globalAlpha = crossSwellOpacity
  context.fillStyle = swell
  context.fill()
  context.restore()
}

function paintWaterFinish(context: CanvasRenderingContext2D, tile: GroundTile, art: WaterArt,
  field: Float32Array | undefined, frozen: boolean): void {
  const { terrainPalette } = art
  if (frozen) {
    context.fillStyle = 'rgba(17, 64, 99, .46)'
    context.fill()
  }
  if (field) paintShallows(context, field, fieldOrigin(tile), art, frozen)
  if (!frozen) paintWaterGlints(context, tile, terrainPalette)
  if (!frozen && terrainPalette.waterDetail === 'oil-slicks') paintHarborOilSlicks(context, tile)
}
