import { DISTRICT_ATLAS, lightDistrictWindows } from './districtSheet'
import { SCENERY_KINDS_BY_ENVIRONMENT, type SceneryProp, type SceneryPropKind } from '@/domain/track/trackEnvironment'
import { isDirectionalPropKind, SCENERY_VARIANTS, type DirectionalPropKind, type SceneryFacing, type SceneryVariant } from '@/domain/track/sceneryTransform'
import type { TreeSeason } from '@/domain/track/treeSeason'
import type { Tree, Vector2 } from '@/domain/model'
import woodlandUrl from '@/assets/baked/environments/scenery/woodland.webp?url&no-inline'
import grassUrl from '@/assets/baked/environments/scenery/grass.webp?url&no-inline'
import desertUrl from '@/assets/baked/environments/scenery/desert.webp?url&no-inline'
import cityUrl from '@/assets/baked/environments/scenery/cityscape.webp?url&no-inline'
import housesUrl from '@/assets/baked/environments/scenery/house-views.webp?url&no-inline'
import binsUrl from '@/assets/baked/environments/scenery/bin-views.webp?url&no-inline'
import sheltersUrl from '@/assets/baked/environments/scenery/shelter-views.webp?url&no-inline'
import towersUrl from '@/assets/baked/environments/scenery/tower-views.webp?url&no-inline'
import toysUrl from '@/assets/baked/environments/scenery/toy-views.webp?url&no-inline'
import blocksUrl from '@/assets/baked/environments/scenery/block-views.webp?url&no-inline'
import kidsUrl from '@/assets/baked/environments/scenery/kids-room.webp?url&no-inline'
import sharedUrl from '@/assets/baked/environments/scenery/shared.webp?url&no-inline'
import { hasDistinctSides, isMirroredAngle } from './sceneryView'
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
type DirectionalSprite = `${DirectionalPropKind}-${'rear' | 'side' | 'east'}-${SceneryVariant}`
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
  if (facing && isDirectionalPropKind(kind)) {
    const side = paintedSide(kind, facing, rotation)
    if (kind === 'kids-blocks' && variant === 3) return TRAIN_FRAMES[side]
    if (side === 'north') return `${kind}-rear-${variant}`
    if (side === 'east') return `${kind}-east-${variant}`
    if (side === 'west') return `${kind}-side-${variant}`
  }
  return variant === 1 ? kind : `${kind}-${variant}`
}

function directionalFrames(kind: DirectionalPropKind): PropSpriteKind[] {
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
  { id: 'house-views', url: housesUrl, columns: SCENERY_VARIANTS.length, kinds: directionalFrames('city-house') },
  { id: 'shelter-views', url: sheltersUrl, columns: SCENERY_VARIANTS.length, kinds: directionalFrames('city-bus-stop') },
  { id: 'tower-views', url: towersUrl, columns: SCENERY_VARIANTS.length, kinds: directionalFrames('city-building') },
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

const CITY_WINDOW_EXPOSURE = 0.76
// Pixel rectangles around the fixtures in the cityscape scenery atlas.
const CITY_WINDOWS = [
  [71, 419, 21, 22], [173, 419, 22, 22], [120, 433, 26, 23],
  [353, 378, 12, 14], [422, 354, 14, 15], [334, 415, 16, 24], [432, 415, 16, 24], [381, 413, 14, 18],
  [585, 368, 18, 21], [680, 368, 12, 21], [576, 413, 19, 26], [684, 413, 22, 26], [635, 419, 13, 14],
  [831, 411, 20, 26], [943, 411, 18, 27], [890, 410, 14, 17],
  [1085, 367, 139, 24], [1085, 406, 139, 26], [1132, 455, 53, 40],
  [1360, 345, 16, 21], [1400, 345, 16, 21], [1438, 345, 16, 21],
  [1360, 385, 16, 21], [1400, 385, 16, 21], [1438, 385, 16, 21],
  [1360, 424, 16, 21], [1400, 424, 16, 21], [1438, 424, 16, 21],
  [1395, 471, 25, 19], [1363, 464, 12, 22], [1440, 464, 12, 21],
  [1588, 359, 27, 31], [1588, 401, 27, 29], [1588, 448, 27, 31],
  [1628, 361, 14, 29], [1653, 361, 14, 29], [1681, 361, 14, 29],
  [1628, 402, 14, 29], [1653, 402, 14, 29], [1681, 402, 14, 29],
  [1721, 327, 11, 27], [1721, 365, 11, 27], [1721, 402, 11, 27], [1721, 444, 11, 27],
  [1636, 453, 54, 43], [1619, 460, 7, 20], [1699, 460, 7, 20],
  [1866, 300, 108, 29], [1850, 353, 137, 29], [1850, 399, 137, 33], [1884, 460, 69, 32],
] as const

const HOUSE_WINDOWS = [
  [58, 165, 20, 23], [118, 165, 19, 23], [178, 165, 20, 23],
  [342, 109, 12, 15], [322, 160, 17, 21], [376, 160, 17, 21], [428, 160, 17, 21],
  [584, 157, 15, 20], [632, 157, 16, 20], [683, 157, 15, 20],
  [836, 156, 17, 21], [889, 156, 17, 21], [943, 156, 16, 21],
  [95, 426, 23, 27], [176, 426, 23, 27],
  [383, 361, 14, 18], [349, 416, 20, 27], [421, 416, 20, 27],
  [642, 363, 15, 19], [607, 414, 19, 26], [675, 414, 19, 26],
  [862, 414, 19, 26], [935, 414, 20, 26],
  [70, 681, 27, 8], [139, 677, 44, 35], [370, 612, 13, 17], [393, 669, 20, 30],
  [612, 621, 13, 15], [634, 667, 38, 29], [836, 666, 14, 29], [905, 666, 37, 29],
] as const

const TOWER_WINDOWS = [
  [58, 105, 138, 28], [58, 147, 138, 25],
  [335, 100, 16, 17], [416, 100, 16, 17], [335, 139, 16, 17], [416, 139, 16, 17], [335, 176, 16, 9], [416, 176, 16, 9],
  [570, 74, 10, 151], [678, 104, 42, 29], [678, 149, 42, 28], [699, 198, 21, 31],
  [847, 51, 95, 31], [824, 106, 142, 26], [824, 149, 142, 27],
  [140, 358, 22, 23], [140, 397, 22, 22], [140, 436, 22, 22],
  [362, 351, 15, 17], [362, 389, 15, 18], [362, 428, 15, 16],
  [619, 340, 7, 22], [619, 387, 7, 21], [619, 431, 7, 21],
  [701, 340, 7, 22], [701, 387, 7, 21], [701, 435, 7, 20],
  [861, 302, 77, 25], [930, 347, 16, 24], [930, 389, 16, 23], [930, 431, 16, 23],
  [97, 614, 22, 20], [97, 652, 22, 21], [97, 692, 22, 20],
  [342, 605, 15, 17], [342, 645, 15, 17], [342, 684, 15, 17],
  [406, 605, 10, 16], [406, 645, 10, 16], [406, 684, 10, 16],
  [635, 617, 65, 32], [635, 663, 65, 31], [635, 714, 65, 31],
  [855, 559, 63, 24], [859, 602, 15, 23], [859, 644, 15, 22], [859, 686, 15, 22],
] as const

const CITY_FIXTURES = new Map<string, ReadonlyArray<readonly [number, number, number, number]>>([
  ['cityscape', CITY_WINDOWS], ['house-views', HOUSE_WINDOWS], ['tower-views', TOWER_WINDOWS],
  ['shelter-views', []], ['bin-views', []],
])

function restoreCityWindows(context: CanvasRenderingContext2D, image: HTMLImageElement, id: string): void {
  context.save()
  context.globalCompositeOperation = 'source-over'
  context.globalAlpha = CITY_WINDOW_EXPOSURE
  for (const [x, y, width, height] of CITY_FIXTURES.get(id) ?? []) {
    context.drawImage(image, x, y, width, height, x, y, width, height)
  }
  context.restore()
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
    tinted = document.createElement('canvas')
    tinted.width = image.naturalWidth
    tinted.height = image.naturalHeight
    const context = tinted.getContext('2d')
    if (!context) throw new Error(`Could not tint scenery atlas ${atlas.id}`)
    context.drawImage(image, 0, 0)
    context.globalCompositeOperation = 'source-atop'
    const city = CITY_FIXTURES.has(atlas.id)
    context.fillStyle = city ? NIGHT_LIGHTING.cityscape.structureTint : 'rgba(8,24,39,0.54)'
    context.fillRect(0, 0, tinted.width, tinted.height)
    if (city) restoreCityWindows(context, image, atlas.id)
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
