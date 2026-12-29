import { ROAD_GEOMETRY } from '@/domain/config'
import { isDirectionalPropKind, SCENERY_FACINGS, SCENERY_VARIANTS, type SceneryFacing } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { createGroundCellArt } from '@/presentation/environments/groundCellArt'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { createArtCanvas, getEnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { ROAD_TEXTURE_SURFACES, ROAD_TEXTURE_VARIANTS, roadTextureRepeat } from '@/presentation/environments/roadTextureVariants'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import type { AtlasRow, AtlasStrip } from './atlasCatalog'
import type { environmentContract } from './environmentContract'

type Catalog = ReturnType<typeof environmentContract>
const ORIGIN = { left: -1, right: 1, top: -1, bottom: 1 }
const TILE_COORDINATES = [-1, 0]
const NOMINAL_REPEAT = roadTextureRepeat(0, false)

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

function roads(environment: TrackEnvironmentId, night: boolean): AtlasStrip[] {
  const art = getEnvironmentBitmapArt(environment, night)
  if (!art) throw new Error(`Missing ${environment} bitmap art`)
  return ROAD_TEXTURE_SURFACES.map(label => ({
    label, opaque: true,
    frames: [{ canvas: art.road[label], worldWidth: ROAD_GEOMETRY.surfaceWidth, worldHeight: NOMINAL_REPEAT * ROAD_TEXTURE_VARIANTS }],
  }))
}

function propVariants(environment: TrackEnvironmentId, kind: SceneryPropKind, facing: SceneryFacing | undefined, night: boolean): AtlasStrip[] {
  const props = SCENERY_VARIANTS.map(variant => ({ x: 0, y: 0, kind, variant, ...(facing ? { facing } : {}) }))
  const { sprites } = buildSceneryRenderPlan(environment, props, night ? 'night' : 'day', { bounds: ORIGIN })
  if (sprites.length !== props.length) throw new Error(`Missing ${kind} bitmap variants`)
  return sprites.map(({ image, size, mirrored }, index) => {
    const { canvas, context } = createArtCanvas(image.width, image.height)
    if (mirrored) {
      context.translate(canvas.width, 0)
      context.scale(-1, 1)
    }
    context.drawImage(image, 0, 0)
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
