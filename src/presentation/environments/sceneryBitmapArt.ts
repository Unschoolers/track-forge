import { DISTRICT_ATLAS, lightDistrictWindows } from './districtSheet'
import { SCENERY_KINDS_BY_ENVIRONMENT, type SceneryProp, type SceneryPropKind } from '@/domain/track/trackEnvironment'
import { SCENERY_VARIANTS, type SceneryFacing, type SceneryVariant } from '@/domain/track/sceneryTransform'
import type { TreeSeason } from '@/domain/track/treeSeason'
import type { Tree, Vector2 } from '@/domain/model'
import woodlandUrl from '@/assets/baked/environments/scenery/woodland.webp?url&no-inline'
import grassUrl from '@/assets/baked/environments/scenery/grass.webp?url&no-inline'
import desertUrl from '@/assets/baked/environments/scenery/desert.webp?url&no-inline'
import cityUrl from '@/assets/baked/environments/scenery/cityscape.webp?url&no-inline'
import binsUrl from '@/assets/baked/environments/scenery/bin-views.webp?url&no-inline'
import sheltersUrl from '@/assets/baked/environments/scenery/shelter-views.webp?url&no-inline'
import toysUrl from '@/assets/baked/environments/scenery/toy-views.webp?url&no-inline'
import blocksUrl from '@/assets/baked/environments/scenery/block-views.webp?url&no-inline'
import kidsUrl from '@/assets/baked/environments/scenery/kids-room.webp?url&no-inline'
import sharedUrl from '@/assets/baked/environments/scenery/shared.webp?url&no-inline'
import { hasDistinctSides, isMirroredAngle, usesDirectionalFrames, type ElevationPropKind } from './sceneryView'
import { createArtCanvas } from './meadowBitmapArt'
import { createGroundTileRandom } from './groundTexture'
import { NIGHT_LIGHTING } from '../nightLighting'

const TREE_CANOPIES = {
  summer: ['tree', 'tree-summer-2', 'tree-summer-3', 'tree-summer-4'],
  spring: ['tree-spring', 'tree-spring-2', 'tree-spring-3', 'tree-spring-4'],
  autumn: ['tree-autumn', 'tree-autumn-2', 'tree-autumn-3', 'tree-autumn-4'],
  winter: ['tree-winter', 'tree-winter-2', 'tree-winter-3', 'tree-winter-4'],
} as const satisfies Record<TreeSeason, readonly string[]>
const TREE_POSITION_HASH = { scale: 8, x: 73_856_093, y: 19_349_663 } as const
const CANOPY_VARIANT_SALT = 0xb8c7
const PROP_VARIANT_SALT = 0x91d3
const SCENERY_ATLAS_COLUMNS = 8
const SCENERY_BITMAP_CACHE_LIMIT = 40

export type TreeSpriteKind = (typeof TREE_CANOPIES)[TreeSeason][number]
type ExtraPropVariant = Exclude<SceneryVariant, 1>
type DirectionalSprite = `${ElevationPropKind}-${'rear' | 'side' | 'east'}-${SceneryVariant}`
export type PropSpriteKind = DirectionalSprite | SceneryPropKind | `${SceneryPropKind}-${ExtraPropVariant}`
export type ScenerySpriteKind = PropSpriteKind | TreeSpriteKind

// The original train is painted in profile. Keep that view for camera
// mode, but make a direction arrow point along the locomotive's nose.
const TRAIN_FRAMES = {
  west: 'kids-blocks-3', north: 'kids-blocks-side-3', east: 'kids-blocks-rear-3', south: 'kids-blocks-east-3',
} as const satisfies Record<SceneryFacing, PropSpriteKind>

function paintedSide(kind: SceneryPropKind, facing: SceneryFacing, rotation: number): SceneryFacing {
  if (facing === 'north' || facing === 'south') return facing
  if (!hasDistinctSides(kind)) return 'west'
  // The renderer mirrors the opposite wall to preserve the opening direction.
  if (isMirroredAngle(rotation)) return facing === 'east' ? 'west' : 'east'
  return facing
}

export function propSpriteKind(kind: SceneryPropKind, variant: SceneryVariant, facing?: SceneryFacing, rotation = 0): PropSpriteKind {
  if (facing && usesDirectionalFrames(kind)) {
    const side = paintedSide(kind, facing, rotation)
    if (kind === 'kids-blocks' && variant === 3) return TRAIN_FRAMES[side]
    if (side === 'north') return `${kind}-rear-${variant}`
    if (side === 'east') return `${kind}-east-${variant}`
    if (side === 'west') return `${kind}-side-${variant}`
  }
  return variant === 1 ? kind : `${kind}-${variant}`
}

function directionalFrames(kind: ElevationPropKind): PropSpriteKind[] {
  const rows: ('rear' | 'side' | 'east')[] = ['rear', 'side']
  if (hasDistinctSides(kind)) rows.push('east')
  return rows.flatMap(row => SCENERY_VARIANTS.map((variant): PropSpriteKind => `${kind}-${row}-${variant}`))
}

export function propSpriteVariants(kind: SceneryPropKind): readonly PropSpriteKind[] {
  return SCENERY_VARIANTS.map(variant => propSpriteKind(kind, variant))
}
export type SceneryBitmapResolver = (kind: ScenerySpriteKind, night: boolean) => HTMLCanvasElement | HTMLImageElement | undefined
export const SCENERY_SPRITE_SIZE = 256
export const WOODLAND_ATLAS = { id: 'woodland', url: woodlandUrl, columns: 4, rows: 4 } as const

interface AtlasDefinition {
  readonly id: string
  readonly url: string
  readonly columns: number
  readonly kinds: readonly ScenerySpriteKind[]
}

/** Atlas placement is independent of the persisted prop IDs. Cells contain
 * transparent gutters so rotated or filtered sprites never sample neighbors. */
export const SCENERY_ATLASES = [
  { id: 'grass', url: grassUrl, columns: SCENERY_ATLAS_COLUMNS, kinds: SCENERY_KINDS_BY_ENVIRONMENT.grass.flatMap(propSpriteVariants) },
  { id: 'desert', url: desertUrl, columns: SCENERY_ATLAS_COLUMNS, kinds: SCENERY_KINDS_BY_ENVIRONMENT.desert.flatMap(propSpriteVariants) },
  { id: 'cityscape', url: cityUrl, columns: SCENERY_ATLAS_COLUMNS, kinds: SCENERY_KINDS_BY_ENVIRONMENT.cityscape.flatMap(propSpriteVariants) },
  { id: 'kids-room', url: kidsUrl, columns: SCENERY_ATLAS_COLUMNS, kinds: SCENERY_KINDS_BY_ENVIRONMENT['kids-room'].flatMap(propSpriteVariants) },
  { id: 'shared', url: sharedUrl, columns: SCENERY_ATLAS_COLUMNS, kinds: Object.values(TREE_CANOPIES).flat() },
  { id: 'shelter-views', url: sheltersUrl, columns: SCENERY_VARIANTS.length, kinds: directionalFrames('city-bus-stop') },
  { id: 'bin-views', url: binsUrl, columns: SCENERY_VARIANTS.length, kinds: directionalFrames('city-trash-bin') },
  { id: 'toy-views', url: toysUrl, columns: SCENERY_VARIANTS.length, kinds: [...directionalFrames('kids-teddy'), ...directionalFrames('kids-dinosaur')] },
  { id: 'block-views', url: blocksUrl, columns: SCENERY_VARIANTS.length, kinds: directionalFrames('kids-blocks') },
] as const satisfies readonly AtlasDefinition[]

interface AtlasCell {
  readonly atlas: AtlasDefinition
  readonly x: number
  readonly y: number
}
const cells = new Map<ScenerySpriteKind, AtlasCell>()
for (const atlas of SCENERY_ATLASES) {
  atlas.kinds.forEach((kind, index) => {
    if (cells.has(kind)) throw new Error(`Duplicate scenery artwork: ${kind}`)
    cells.set(kind, { atlas, x: (index % atlas.columns) * SCENERY_SPRITE_SIZE, y: Math.floor(index / atlas.columns) * SCENERY_SPRITE_SIZE })
  })
}

export function sceneryAtlasCell(kind: ScenerySpriteKind): AtlasCell {
  const cell = cells.get(kind)
  if (!cell) throw new Error(`Missing scenery frame ${kind}`)
  return cell
}

export function treeSpriteKind(season: TreeSeason | undefined, variant: SceneryVariant = 1): TreeSpriteKind {
  const frames = TREE_CANOPIES[season ?? 'summer']
  return frames[variant - 1] ?? frames[0]
}

/** CSS crops use the same atlas cells as the runtime, without making thumbnail textures. */
export function sceneryThumbnail(frame: ScenerySpriteKind) {
  const { atlas, x, y } = sceneryAtlasCell(frame)
  const rows = Math.ceil(atlas.kinds.length / atlas.columns)
  const column = x / SCENERY_SPRITE_SIZE
  const row = y / SCENERY_SPRITE_SIZE
  return {
    backgroundImage: `url("${atlas.url}")`,
    backgroundSize: `${100 * atlas.columns}% ${100 * rows}%`,
    backgroundPosition: `${100 * column / (atlas.columns - 1)}% ${100 * row / (rows - 1)}%`,
  }
}

/** World-anchored choices shared by the race canopy, its shadow and reflection. */
export function treeAppearanceRandom(position: Vector2, salt: number): number {
  const { scale, x, y } = TREE_POSITION_HASH
  const seed = Math.imul(Math.round(position.x * scale), x) ^ Math.imul(Math.round(position.y * scale), y)
  return createGroundTileRandom(seed, salt)()
}

/** Random remains stable at a given position, independent of simulation RNG. */
function randomVariant(position: Vector2, salt: number): SceneryVariant {
  return SCENERY_VARIANTS[Math.floor(treeAppearanceRandom(position, salt) * SCENERY_VARIANTS.length)] ?? 1
}

export function resolvedSceneryVariant(item: SceneryProp | Tree): SceneryVariant {
  return item.variant ?? randomVariant(item, 'kind' in item ? PROP_VARIANT_SALT : CANOPY_VARIANT_SALT)
}

export function raceTreeSpriteKind(tree: Pick<Tree, 'x' | 'y' | 'season' | 'variant'>): TreeSpriteKind {
  return treeSpriteKind(tree.season, resolvedSceneryVariant(tree))
}

export function sceneryPropSpriteKind(prop: SceneryProp): PropSpriteKind {
  return propSpriteKind(prop.kind, resolvedSceneryVariant(prop), prop.facing, prop.rotation)
}

let artwork: ReadonlyMap<string, HTMLImageElement> | undefined
let loading: Promise<void> | undefined
const nightAtlases = new Map<string, HTMLCanvasElement>()
const bitmaps = new Map<string, HTMLCanvasElement>()

const CITY_ATLAS = 'cityscape'
const CITY_SCENERY = new Set([CITY_ATLAS, 'shelter-views', 'bin-views'])

function tintSceneryAtlas(image: HTMLImageElement, id: string): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(image.naturalWidth, image.naturalHeight)
  const tintHeight = id === CITY_ATLAS ? SCENERY_SPRITE_SIZE : canvas.height
  context.drawImage(image, 0, 0)
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = CITY_SCENERY.has(id) ? NIGHT_LIGHTING.cityscape.structureTint : 'rgba(8,24,39,0.54)'
  context.fillRect(0, 0, canvas.width, tintHeight)
  if (id === CITY_ATLAS) {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    lightDistrictWindows(pixels, true)
    context.putImageData(pixels, 0, 0, 0, tintHeight, canvas.width, canvas.height - tintHeight)
  }
  return canvas
}

function loadAtlas(atlas: AtlasDefinition | typeof DISTRICT_ATLAS | typeof WOODLAND_ATLAS): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const width = atlas.columns * SCENERY_SPRITE_SIZE
      const height = ('rows' in atlas ? atlas.rows : Math.ceil(atlas.kinds.length / atlas.columns)) * SCENERY_SPRITE_SIZE
      if (image.naturalWidth !== width || image.naturalHeight !== height) {
        reject(new Error(`Unexpected scenery atlas dimensions: ${atlas.id}`))
      } else resolve(image)
    }
    image.onerror = () => reject(new Error(`Could not load scenery atlas: ${atlas.id}`))
    image.src = atlas.url
  })
}

/** Keep the existing synchronous editor/race/flyover boot contract. Decode
 * the small compressed sheets once, but allocate tinted sheets and crops
 * only when a consumer actually uses them. */
export function loadSceneryBitmapArt(): Promise<void> {
  loading ??= Promise.all([...SCENERY_ATLASES, DISTRICT_ATLAS, WOODLAND_ATLAS].map(async atlas => [atlas.id, await loadAtlas(atlas)] as const))
    .then(entries => { artwork = new Map(entries) })
  return loading
}

export function woodlandSheet(): HTMLImageElement {
  const sheet = artwork?.get(WOODLAND_ATLAS.id)
  if (!sheet) throw new Error('Woodland artwork requires the loaded scenery atlas')
  return sheet
}

export function districtSheet(night: boolean): HTMLImageElement | HTMLCanvasElement {
  const { id } = DISTRICT_ATLAS
  const day = artwork?.get(id)
  if (!day) throw new Error('District artwork requires the loaded scenery atlas')
  if (!night) return day
  const cached = nightAtlases.get(id)
  if (cached) return cached
  const { canvas, context } = createArtCanvas(day.naturalWidth, day.naturalHeight)
  context.drawImage(day, 0, 0)
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  lightDistrictWindows(image)
  context.putImageData(image, 0, 0)
  nightAtlases.set(id, canvas)
  return canvas
}

export interface SceneryAtlasSource {
  readonly id: string
  readonly source: HTMLImageElement | HTMLCanvasElement
  readonly columns: number
  readonly kinds: readonly ScenerySpriteKind[]
}

export function getSceneryAtlas(kind: ScenerySpriteKind, night: boolean): SceneryAtlasSource | undefined {
  if (!artwork) return undefined
  const cell = sceneryAtlasCell(kind)
  const image = artwork.get(cell.atlas.id)
  if (!image) throw new Error(`Missing scenery artwork for ${kind}`)
  const { atlas } = cell
  if (!night) return { ...atlas, source: image }
  let tinted = nightAtlases.get(atlas.id)
  if (!tinted) {
    tinted = tintSceneryAtlas(image, atlas.id)
    nightAtlases.set(atlas.id, tinted)
  }
  return { ...atlas, source: tinted }
}

/** Canopies and ambiguous editor taps use lazily cached cells.
 * Phaser registers named frames directly from the shared sheets. */
export function getSceneryBitmap(kind: ScenerySpriteKind, night: boolean): HTMLCanvasElement | undefined {
  if (!artwork) return undefined
  const key = `${kind}:${night}`
  const existing = bitmaps.get(key)
  if (existing) return existing
  const cell = cells.get(kind)
  const atlas = getSceneryAtlas(kind, night)
  if (!cell || !atlas) throw new Error(`Missing scenery frame ${kind}`)
  const size = SCENERY_SPRITE_SIZE
  const { canvas, context } = createArtCanvas(size)
  context.drawImage(atlas.source, cell.x, cell.y, size, size, 0, 0, size, size)
  // Bound the cache for canopy crops and overlapping editor taps.
  if (bitmaps.size >= SCENERY_BITMAP_CACHE_LIMIT) {
    const oldest = bitmaps.keys().next().value
    if (oldest !== undefined) bitmaps.delete(oldest)
  }
  bitmaps.set(key, canvas)
  return canvas
}
