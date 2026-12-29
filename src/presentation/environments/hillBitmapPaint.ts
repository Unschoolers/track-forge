import { elevationLight, slopeLightOverlay } from '@/phaser/rendering/lighting'
import { GROUND_TILE_SIZE as TILE, type GroundTile, groundTileVariant } from './groundTexture'
import { createArtCanvas, getSnowGroundArt, type EnvironmentBitmapArt } from './meadowBitmapArt'
import { appendTriangle, terrainPattern, type ElevationFace, type TerrainBitmapItem } from './terrainBitmapPrimitives'
import { elevationMaterialForLevel, groupElevationFaces, type ElevationMaterial, type ElevationStrata } from './elevationMaterials'
import { HILL_FIELD_PADDING, HILL_FIELD_RGBA, HILL_FIELD_STEP, hillFaceOpacity, hillFootShade, hillSurfaceHeight, hillLipOpacity, hillMaterialWeights, hillSlopeChannels, hillStrataOpacity, smoothHillField, type HillMaterialWeights } from './hillMaterialField'
import { hillCragField, type HillCragSample } from './hillCragField'
import { paintSnowGroundTile } from './snowGround'
import { paintWetGround } from './wetGroundArt'
import { DAY_SNOW_THEMES } from './daySnowMaterials'
import { lightMeadowPlateau } from './daylightArt'
import { paintKidsRoomHillRim, usesKidsRoomHillRims } from './kidsRoom/terrainRims'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

const FIELD_WORLD_SIZE = HILL_FIELD_PADDING + TILE + HILL_FIELD_PADDING
const FIELD_SIZE = FIELD_WORLD_SIZE / HILL_FIELD_STEP
const HILL_EXPOSURE = { day: 4.65, night: 2.65, nightStrata: 0.65, cragLight: 1.05, cragShadow: 0.85 }
const SHADOW_FEATHER = 5
const ROOM_SLOPE_EXPOSURE = 0.32
const RGB_SHIFT = { red: 16, green: 8 }

type ArtCanvas = ReturnType<typeof createArtCanvas>
type HillMaterial = ElevationMaterial<HTMLCanvasElement>
type HillMask = 'coverage' | 'slope' | 'lighting'

export function hillShadowFilter(context: CanvasRenderingContext2D): string {
  return `blur(${SHADOW_FEATHER * context.canvas.width / TILE}px)`
}

function appendHillMasks(context: CanvasRenderingContext2D, faces: readonly ElevationFace[], level: number): void {
  for (const face of faces) {
    if (face.kind === 'hill-mask' && face.level === level) appendTriangle(context, face.triangle)
  }
}

function paintFieldSlopes(context: CanvasRenderingContext2D, faces: readonly ElevationFace[]): void {
  const batches = new Map<string, Extract<ElevationFace, { kind: 'slope' }>[]>()
  for (const face of faces) {
    if (face.kind !== 'slope') continue
    const color = `rgb(${hillSlopeChannels(face.level, face.height, face.shade).join(',')})`
    const batch = batches.get(color)
    if (batch) batch.push(face)
    else batches.set(color, [face])
  }
  for (const [color, batch] of batches) {
    context.beginPath()
    for (const face of batch) appendTriangle(context, face.triangle)
    context.fillStyle = color
    context.fill()
  }
}

/** Rasterize only the existing mesh samples inside the padded world tile. */
function rasterizeHillField({ context }: ArtCanvas, left: number, top: number, level: number, faces: readonly ElevationFace[]) {
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, FIELD_SIZE, FIELD_SIZE)
  context.save()
  context.setTransform(1 / HILL_FIELD_STEP, 0, 0, 1 / HILL_FIELD_STEP,
    (HILL_FIELD_PADDING - left) / HILL_FIELD_STEP,
    (HILL_FIELD_PADDING - top) / HILL_FIELD_STEP)
  context.beginPath()
  appendHillMasks(context, faces, level)
  context.fillStyle = '#000000'
  context.fill()
  context.clip()
  paintFieldSlopes(context, faces)
  context.restore()
  return smoothHillField(context.getImageData(0, 0, FIELD_SIZE, FIELD_SIZE).data, FIELD_SIZE, FIELD_SIZE)
}

function paintUpperHillShadow(target: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], levelFaces: readonly ElevationFace[], night: boolean): void {
  if (!items.some(item => item.kind === 'hill-upper-shadow')) return
  // The upper artwork covers its own projection. Clip its lower receiver
  // to the rounded base so the shadow cannot reach neighboring water here.
  target.save()
  target.beginPath()
  appendHillMasks(target, levelFaces, 1)
  target.clip()
  target.beginPath()
  for (const item of items) {
    if (item.kind === 'hill-upper-shadow') appendTriangle(target, item.triangle)
  }
  target.fillStyle = night ? 'rgba(10,18,34,0.17)' : 'rgba(14,27,42,0.32)'
  target.filter = hillShadowFilter(target)
  target.fill()
  target.restore()
}

const SNOW_SLOPE = {
  slopeShadow: '38,57,90', slopeLight: '249,252,255', slopeShadowStrength: 0.20, slopeLightStrength: 0.10,
}

function hillAccentOpacity(strata: ElevationStrata | undefined, weights: HillMaterialWeights, level: number, crag?: HillCragSample): number {
  if (!strata) return 0
  if (crag) return hillStrataOpacity(strata, crag.height + crag.strataVariation, crag.face)
  const bands = hillStrataOpacity(strata, weights.height, weights.slope)
  const lip = level > 1 ? hillLipOpacity(weights.coverage) * strata.strength : 0
  return Math.max(bands, lip)
}

function hillLightingWriter(material: HillMaterial, { snow, night, roomRims }: HillTile, level: number) {
  const shading = snow ? SNOW_SLOPE : material.shading
  const strata = snow || roomRims ? undefined : material.strata
  const lightColor = shading.slopeLight.split(',').map(Number)
  const shadowColor = shading.slopeShadow.split(',').map(Number)
  const exposure = HILL_EXPOSURE[night ? 'night' : 'day']
  const accentExposure = night ? HILL_EXPOSURE.nightStrata : 1
  const ambient = slopeLightOverlay(1, night)
  const { alpha, max } = HILL_FIELD_RGBA
  const sky = [ambient.color >> RGB_SHIFT.red, (ambient.color >> RGB_SHIFT.green) & max, ambient.color & max]
  return (pixels: Uint8ClampedArray, offset: number, weights: HillMaterialWeights, crag?: HillCragSample): void => {
    const light = (weights.light + (crag?.rimLight ?? 0) * HILL_EXPOSURE.cragLight) * shading.slopeLightStrength * exposure
    const lift = elevationLight(hillSurfaceHeight(level, weights)) * ambient.alpha * (1 - weights.shadow)
    const contact = hillFootShade(weights) * accentExposure
    const shadow = contact + (weights.shadow + (crag?.footShadow ?? 0) * HILL_EXPOSURE.cragShadow) * shading.slopeShadowStrength * exposure
    const accent = hillAccentOpacity(strata, weights, level, crag) * accentExposure
    const strength = light + shadow + accent + lift
    for (let c = 0; c < alpha; c++) {
      pixels[offset + c] = strength > 0
        ? ((lightColor[c] ?? 0) * light + (shadowColor[c] ?? 0) * shadow +
          (sky[c] ?? 0) * lift + (strata?.color[c] ?? 0) * accent) / strength
        : 0
    }
    pixels[offset + alpha] = Math.min(1, strength) * max
  }
}

function hillMaskWriter(mask: ArtCanvas, values: Uint8ClampedArray, material: HillMaterial, world: HillTile, level: number) {
  const pixels = mask.context.createImageData(FIELD_SIZE, FIELD_SIZE)
  const { snow, left, top } = world
  const crags = !snow && material.relief === 'natural' ? hillCragField(values, FIELD_SIZE, { x: left, y: top }, level) : undefined
  const writeLighting = hillLightingWriter(material, world, level)
  const { channels, blue, alpha, max } = HILL_FIELD_RGBA
  return (channel: HillMask): void => {
    for (let offset = 0; offset < values.length; offset += channels) {
      const crag = crags?.[offset / channels]
      const weights = crag ?? hillMaterialWeights(values, offset)
      if (channel !== 'lighting') {
        pixels.data[offset] = max
        pixels.data[offset + 1] = max
        pixels.data[offset + blue] = max
        pixels.data[offset + alpha] = hillMaskOpacity(channel, weights, crag) * max
        continue
      }
      writeLighting(pixels.data, offset, weights, crag)
    }
    mask.context.putImageData(pixels, 0, 0)
  }
}

function hillMaskOpacity(channel: Exclude<HillMask, 'lighting'>, weights: HillMaterialWeights, crag?: HillCragSample): number {
  if (channel === 'coverage') return weights.coverage
  return crag?.face ?? hillFaceOpacity(weights.slope, weights.coverage)
}

interface HillTile {
  readonly art: EnvironmentBitmapArt
  readonly left: number
  readonly top: number
  readonly resolution: number
  readonly tile: GroundTile
  readonly snow: boolean
  readonly wet: boolean
  readonly environment: TrackEnvironmentId
  readonly night: boolean
  readonly roomRims: boolean
}

function fillTile(context: CanvasRenderingContext2D, { left, top }: HillTile, style: string | CanvasPattern): void {
  context.fillStyle = style
  context.fillRect(left, top, TILE, TILE)
}

function setHillTransform(context: CanvasRenderingContext2D, { left, top, resolution }: HillTile): void {
  const scale = resolution / TILE
  context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale)
}

function fillSnowHillSurface(context: CanvasRenderingContext2D, slope: ArtCanvas, material: HillMaterial, world: HillTile, level: number): void {
  const { left, top, tile, night } = world
  paintSnowGroundTile(context, getSnowGroundArt(night), tile)
  if (level > 1) fillTile(context, world, 'rgba(233,247,255,0.22)')
  setHillTransform(slope.context, world)
  slope.context.clearRect(left, top, TILE, TILE)
  fillTile(slope.context, world, terrainPattern(slope.context, material.slope))
  if (night) fillTile(slope.context, world, 'rgba(8,21,52,0.48)')
}

function fillHillSurface(hill: ArtCanvas, slope: ArtCanvas, material: HillMaterial, world: HillTile, level: number): boolean {
  const { left, top, tile, night, snow } = world
  const context = hill.context
  setHillTransform(context, world)
  context.clearRect(left, top, TILE, TILE)
  if (snow) {
    fillSnowHillSurface(context, slope, material, world, level)
    return true
  }
  // Match the ground's world scale without upsampling a 256px overview on the lower terrace.
  const usesGround = material.plateau === world.art.elevationMaterials[0].plateau
  const plateau = usesGround && world.art.highResolutionGround ? world.art.highResolutionGround : material.plateau
  fillTile(context, world, terrainPattern(context, plateau))
  lightMeadowPlateau(context, world.art.daylight, tile)
  if (night && !usesGround) fillTile(context, world, 'rgba(8,24,39,0.54)')
  fillTile(context, world, material.shading.plateauGlaze)
  if (world.wet) paintWetGround(context, { ...world, variant: groundTileVariant(tile.x, tile.y) })
  if (world.roomRims || material.plateau === material.slope) return false
  setHillTransform(slope.context, world)
  slope.context.clearRect(left, top, TILE, TILE)
  fillTile(slope.context, world, terrainPattern(slope.context, material.slope))
  if (night) fillTile(slope.context, world, 'rgba(8,24,39,0.54)')
  if (world.wet) fillTile(slope.context, world, 'rgba(10,26,39,0.27)')
  return true
}

function composeHillLevel(
  { hill, slope, mask }: { hill: ArtCanvas; slope: ArtCanvas; mask: ArtCanvas },
  material: HillMaterial,
  world: HillTile,
  level: number,
  values: Uint8ClampedArray,
): void {
  const { left, top } = world
  const writeMask = hillMaskWriter(mask, values, material, world, level)
  const drawMask = (context: CanvasRenderingContext2D): void => {
    context.drawImage(mask.canvas, left - HILL_FIELD_PADDING, top - HILL_FIELD_PADDING, FIELD_WORLD_SIZE, FIELD_WORLD_SIZE)
  }
  if (fillHillSurface(hill, slope, material, world, level)) {
    writeMask('slope')
    slope.context.globalCompositeOperation = 'destination-in'
    drawMask(slope.context)
    slope.context.globalCompositeOperation = 'source-over'
    hill.context.save()
    if (world.snow) hill.context.globalAlpha = DAY_SNOW_THEMES[world.environment].slopeExposure
    hill.context.drawImage(slope.canvas, left, top, TILE, TILE)
    hill.context.restore()
  }
  writeMask('lighting')
  if (world.roomRims) {
    hill.context.save()
    hill.context.globalAlpha = ROOM_SLOPE_EXPOSURE
    drawMask(hill.context)
    hill.context.restore()
    return
  }
  drawMask(hill.context)
  writeMask('coverage')
  hill.context.globalCompositeOperation = 'destination-in'
  drawMask(hill.context)
  hill.context.globalCompositeOperation = 'source-over'
}

function clipHillLevel(context: CanvasRenderingContext2D, faces: readonly ElevationFace[], level: number): void {
  context.beginPath()
  appendHillMasks(context, faces, level)
  context.clip()
}

export function paintHillBitmap(
  target: CanvasRenderingContext2D,
  faces: readonly ElevationFace[],
  items: readonly TerrainBitmapItem[],
  { art, tile, night, snow, wet, environment }: { art: EnvironmentBitmapArt; tile: GroundTile; night: boolean; snow: boolean; wet: boolean; environment: TrackEnvironmentId },
): void {
  const resolution = target.canvas.width
  const left = tile.x * TILE
  const top = tile.y * TILE
  const roomRims = usesKidsRoomHillRims({ environment, snow })
  const world: HillTile = { art, left, top, resolution, tile, night, snow, wet, environment, roomRims }
  const field = createArtCanvas(FIELD_SIZE)
  const sources = { hill: createArtCanvas(resolution), slope: createArtCanvas(resolution), mask: createArtCanvas(FIELD_SIZE) }
  for (const [level, levelFaces] of groupElevationFaces(faces)) {
    if (!levelFaces.some(face => face.kind === 'hill-mask')) continue
    const material = elevationMaterialForLevel(art.elevationMaterials, level)
    const values = rasterizeHillField(field, left, top, level, levelFaces)
    composeHillLevel(sources, material, world, level, values)
    // Both terraces stay inside the rounded union, including where a
    // direct rise touches ground or water.
    target.save()
    clipHillLevel(target, faces, 1)
    if (roomRims && level > 1) clipHillLevel(target, levelFaces, level)
    target.drawImage(sources.hill.canvas, left, top, TILE, TILE)
    if (roomRims) paintKidsRoomHillRim(target, items, level, night)
    target.restore()
    if (level === 1) paintUpperHillShadow(target, items, levelFaces, night)
  }
}
