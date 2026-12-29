import { ROAD_GEOMETRY } from '@/domain/config'
import type { SurfaceId } from '@/domain/model'
import { isDirectionalPropKind, SCENERY_FACINGS, SCENERY_VARIANTS, type SceneryFacing } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { groundFrame } from '@/presentation/environments/daylightArt'
import { GROUND_TILE_PADDING, getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { createGroundCellArt } from '@/presentation/environments/groundCellArt'
import { GROUND_TILE_SIZE, groundTileVariant } from '@/presentation/environments/groundTexture'
import { kidsRoomRoadStrip } from '@/presentation/environments/kidsRoomRoadArt'
import { createArtCanvas, getEnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { ROAD_TEXTURE_SURFACES, ROAD_TEXTURE_VARIANTS, roadTextureRepeat } from '@/presentation/environments/roadTextureVariants'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import type { AtlasRow, AtlasStrip } from './atlasCatalog'
import type { environmentContract } from './environmentContract'

type Catalog = ReturnType<typeof environmentContract>
const ORIGIN = { left: -1, right: 1, top: -1, bottom: 1 }
const TILE_COORDINATES = [-1, 0]
const NOMINAL_REPEAT = roadTextureRepeat(0, false)
const ROAD_STRIP_LENGTH = NOMINAL_REPEAT * ROAD_TEXTURE_VARIANTS
const ROAD_SAMPLE_WIDTH = 128
const CENTER = .5

function ground(environment: TrackEnvironmentId, night: boolean, wet: boolean): AtlasStrip {
  const art = createGroundCellArt(night, false, wet, environment)
  const size = TILE_COORDINATES.length * GROUND_TILE_SIZE
  const { canvas, context } = createArtCanvas(size)
  for (const x of TILE_COORDINATES) {
    for (const y of TILE_COORDINATES) {
      const cell = art.cells[art.index(x, y)]
      if (!cell) throw new Error(`Missing ground tile at ${x}, ${y}`)
      context.drawImage(cell, (x + 1) * GROUND_TILE_SIZE, (y + 1) * GROUND_TILE_SIZE)
    }
  }
  return { label: 'Four tiles at the world origin', opaque: true, frames: [{ canvas, worldWidth: size, worldHeight: size }] }
}

function kidsRoomRoadSample(source: HTMLCanvasElement, surface: SurfaceId, night: boolean): AtlasStrip {
  const { canvas, context } = createArtCanvas(ROAD_SAMPLE_WIDTH, ROAD_STRIP_LENGTH)
  for (let y = 0; y * GROUND_TILE_SIZE < canvas.height; y++) {
    const frame = groundFrame({ x: 0, y, variant: groundTileVariant(0, y) }, night)
    const tile = getEnvironmentTileImage('kids-room', frame, night)
    context.drawImage(tile, -GROUND_TILE_PADDING, y * GROUND_TILE_SIZE - GROUND_TILE_PADDING)
  }
  const inset = (canvas.width - ROAD_GEOMETRY.edgeWidth) * CENTER
  context.drawImage(kidsRoomRoadStrip(source, surface, night), inset, 0, ROAD_GEOMETRY.edgeWidth, ROAD_STRIP_LENGTH)
  return { label: surface, opaque: true, frames: [{ canvas, worldWidth: canvas.width, worldHeight: canvas.height }] }
}

function roads(environment: TrackEnvironmentId, night: boolean): AtlasStrip[] {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) throw new Error(`Missing ${environment} bitmap art`)
  if (environment === 'kids-room') return ROAD_TEXTURE_SURFACES.map(surface => kidsRoomRoadSample(art.road[surface], surface, night))
  return ROAD_TEXTURE_SURFACES.map(label => ({
    label, opaque: true,
    frames: [{ canvas: art.road[label], worldWidth: ROAD_GEOMETRY.surfaceWidth, worldHeight: ROAD_STRIP_LENGTH }],
  }))
}

function propVariants(environment: TrackEnvironmentId, kind: SceneryPropKind, facing: SceneryFacing | undefined, night: boolean): AtlasStrip[] {
  const props = SCENERY_VARIANTS.map(variant => ({ x: 0, y: 0, kind, variant, ...(facing ? { facing } : {}) }))
  const { sprites } = buildSceneryRenderPlan(environment, props, night ? 'night' : 'day', { bounds: ORIGIN })
  if (sprites.length !== props.length) throw new Error(`Missing ${kind} bitmap variants`)
  return sprites.map(({ image, size, rotation, mirrored }, index) => {
    const { canvas, context } = createArtCanvas(image.width, image.height)
    context.translate(canvas.width * CENTER, canvas.height * CENTER)
    context.rotate(rotation)
    if (mirrored) context.scale(-1, 1)
    context.drawImage(image, -canvas.width * CENTER, -canvas.height * CENTER)
    return { label: `Variant ${index + 1}`, frames: [{ canvas, worldWidth: size, worldHeight: size }] }
  })
}

function propRows({ environment, props }: Catalog): AtlasRow[] {
  const { scenery } = getTrackEnvironment(environment)
  return props.flatMap(kind => {
    const art = scenery[kind]
    if (!art) throw new Error(`Missing ${kind} presentation`)
    const facings = isDirectionalPropKind(kind) ? SCENERY_FACINGS : [undefined]
    return facings.map(facing => ({
      label: facing ? `${art.label} · ${facing}` : art.label, distinct: true,
      day: propVariants(environment, kind, facing, false), night: propVariants(environment, kind, facing, true),
    }))
  })
}

export function environmentRows(contract: Catalog): AtlasRow[] {
  const { environment } = contract
  return [
    { label: 'Ground', day: [ground(environment, false, false)], night: [ground(environment, true, false)] },
    { label: 'Wet ground', day: [ground(environment, false, true)], night: [ground(environment, true, true)] },
    { label: 'Road surfaces', distinct: true, day: roads(environment, false), night: roads(environment, true) },
    ...propRows(contract),
  ]
}
