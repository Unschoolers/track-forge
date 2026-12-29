import { DESERT_SHEETS } from './desert/sheets'
import { CITY_SHEETS, lightDistrictWindows, type CitySheetFeature } from './districtSheet'
import { SCENERY_KINDS_BY_ENVIRONMENT, type SceneryProp, type SceneryPropKind } from '@/domain/track/trackEnvironment'
import { SCENERY_VARIANTS, type SceneryVariant } from '@/domain/track/sceneryTransform'
import type { TreeSeason } from '@/domain/track/treeSeason'
import type { Tree, Vector2 } from '@/domain/model'
import woodlandUrl from '@/assets/baked/environments/scenery/woodland.webp?url&no-inline'
import grassUrl from '@/assets/baked/environments/scenery/grass.webp?url&no-inline'
import desertUrl from '@/assets/baked/environments/scenery/desert.webp?url&no-inline'
import cityUrl from '@/assets/baked/environments/scenery/cityscape.webp?url&no-inline'
import kidsUrl from '@/assets/baked/environments/scenery/kids-room.webp?url&no-inline'
import bedroomUrl from '@/assets/baked/environments/scenery/bedroom.webp?url&no-inline'
import plushUrl from '@/assets/baked/environments/scenery/plush.webp?url&no-inline'
import sharedUrl from '@/assets/baked/environments/scenery/shared.webp?url&no-inline'
import { createArtCanvas } from './meadowBitmapArt'
import { createGroundTileRandom } from './groundTexture'
import { NIGHT_LIGHTING } from '../nightLighting'
import { paintPlushPixels } from './kidsRoom/plushPaint'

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
export type PropSpriteKind = SceneryPropKind | `${SceneryPropKind}-${ExtraPropVariant}`
export type ScenerySpriteKind = PropSpriteKind | TreeSpriteKind

export function propSpriteKind(kind: SceneryPropKind, variant: SceneryVariant): PropSpriteKind {
  return variant === 1 ? kind : `${kind}-${variant}`
}

export function propSpriteVariants(kind: SceneryPropKind): readonly PropSpriteKind[] {
  return SCENERY_VARIANTS.map(variant => propSpriteKind(kind, variant))
}
export type SceneryBitmapResolver = (kind: ScenerySpriteKind, night: boolean) => HTMLCanvasElement | HTMLImageElement | undefined
export const SCENERY_SPRITE_SIZE = 256
export const WOODLAND_ATLAS = { id: 'woodland', url: woodlandUrl, columns: 4, rows: 4 } as const
export const BEDROOM_ATLAS = { id: 'bedroom', url: bedroomUrl, columns: 4, rows: 4 } as const
export const PLUSH_ATLAS = { id: 'plush', url: plushUrl, columns: 4, rows: 1 } as const
const BEDROOM_FEATURES = [
  'kids-sock', 'kids-bricks', 'kids-yarn', 'kids-pillow',
] as const
export type BedroomZoneFeature = (typeof BEDROOM_FEATURES)[number] | 'kids-teddy' | 'kids-blocks' | 'kids-dinosaur'

/** These two zone sprites still resolve to the exact manually placed prop art. */
export function isManualBedroomProp(feature: BedroomZoneFeature): feature is 'kids-blocks' | 'kids-dinosaur' {
  return feature === 'kids-blocks' || feature === 'kids-dinosaur'
}

export function isBedroomZoneFeature(feature: string): feature is BedroomZoneFeature {
  return feature === 'kids-teddy' || feature === 'kids-blocks' || feature === 'kids-dinosaur' || BEDROOM_FEATURES.some(kind => kind === feature)
}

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
  return propSpriteKind(prop.kind, resolvedSceneryVariant(prop))
}

let artwork: ReadonlyMap<string, HTMLImageElement> | undefined
let loading: Promise<void> | undefined
const nightAtlases = new Map<string, HTMLCanvasElement>()
const bitmaps = new Map<string, HTMLCanvasElement>()

const CITY_ATLAS = 'cityscape'
const SCENERY_NIGHT_TINT = 'rgba(8,24,39,0.54)'

function tintSceneryAtlas(image: HTMLImageElement, id: string): HTMLCanvasElement {
  const { canvas, context } = createArtCanvas(image.naturalWidth, image.naturalHeight)
  const tintHeight = id === CITY_ATLAS ? SCENERY_SPRITE_SIZE : canvas.height
  context.drawImage(image, 0, 0)
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = id === CITY_ATLAS ? NIGHT_LIGHTING.cityscape.structureTint : SCENERY_NIGHT_TINT
  context.fillRect(0, 0, canvas.width, tintHeight)
  if (id === CITY_ATLAS) {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    lightDistrictWindows(pixels)
    context.putImageData(pixels, 0, 0, 0, tintHeight, canvas.width, canvas.height - tintHeight)
  }
  return canvas
}

const ARTWORK_SHEETS = [...SCENERY_ATLASES, ...Object.values(CITY_SHEETS), ...Object.values(DESERT_SHEETS), WOODLAND_ATLAS, BEDROOM_ATLAS, PLUSH_ATLAS]

function loadAtlas(atlas: (typeof ARTWORK_SHEETS)[number]): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const size = 'cell' in atlas ? atlas.cell : SCENERY_SPRITE_SIZE
      const width = atlas.columns * size
      const height = ('rows' in atlas ? atlas.rows : Math.ceil(atlas.kinds.length / atlas.columns)) * size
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
  loading ??= Promise.all(ARTWORK_SHEETS.map(async atlas => [atlas.id, await loadAtlas(atlas)] as const))
    .then(entries => { artwork = new Map(entries) })
  return loading
}

export function desertSheet(feature: keyof typeof DESERT_SHEETS): HTMLImageElement {
  const { id } = DESERT_SHEETS[feature]
  const sheet = artwork?.get(id)
  if (!sheet) throw new Error('Desert artwork requires the loaded scenery atlas')
  return sheet
}

export function woodlandSheet(): HTMLImageElement {
  const sheet = artwork?.get(WOODLAND_ATLAS.id)
  if (!sheet) throw new Error('Woodland artwork requires the loaded scenery atlas')
  return sheet
}

export function bedroomSheet(): HTMLImageElement {
  const sheet = artwork?.get(BEDROOM_ATLAS.id)
  if (!sheet) throw new Error('Bedroom artwork requires the loaded scenery atlas')
  return sheet
}

export function districtSheet(feature: CitySheetFeature): HTMLImageElement {
  const { id } = CITY_SHEETS[feature]
  const sheet = artwork?.get(id)
  if (!sheet) throw new Error('District artwork requires the loaded scenery atlas')
  return sheet
}

export interface SceneryAtlasSource {
  readonly id: string
  readonly source: HTMLImageElement | HTMLCanvasElement
  readonly columns: number
  readonly kinds: readonly ScenerySpriteKind[]
}

function sceneryAtlasImage(image: HTMLImageElement, id: string, night: boolean): HTMLImageElement | HTMLCanvasElement {
  if (!night) return image
  let tinted = nightAtlases.get(id)
  if (!tinted) {
    tinted = tintSceneryAtlas(image, id)
    nightAtlases.set(id, tinted)
  }
  return tinted
}

export function getSceneryAtlas(kind: ScenerySpriteKind, night: boolean): SceneryAtlasSource | undefined {
  if (!artwork) return undefined
  const { atlas } = sceneryAtlasCell(kind)
  const image = artwork.get(atlas.id)
  if (!image) throw new Error(`Missing scenery artwork for ${kind}`)
  return { ...atlas, source: sceneryAtlasImage(image, atlas.id, night) }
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
  return retainBitmap(key, atlas.source, cell.x, cell.y)
}

/** The bedroom sheet supplies the overhead versions used by zone brushes. */
export function bedroomZoneBitmap(feature: BedroomZoneFeature, variant: SceneryVariant, night: boolean, finish = 0): HTMLCanvasElement {
  if (feature === 'kids-teddy') return plushZoneBitmap(variant, finish, night)
  if (isManualBedroomProp(feature)) {
    const bitmap = getSceneryBitmap(propSpriteKind(feature, variant), night)
    if (!bitmap) throw new Error('Zone artwork requires the loaded scenery atlas')
    return bitmap
  }
  const key = `${BEDROOM_ATLAS.id}:${feature}:${variant}:${night}`
  const existing = bitmaps.get(key)
  if (existing) return existing
  const size = SCENERY_SPRITE_SIZE
  const row = BEDROOM_FEATURES.indexOf(feature)
  return retainBitmap(key, bedroomSheet(), (variant - 1) * size, row * size, night ? tintSceneryCell : undefined)
}

function plushZoneBitmap(variant: SceneryVariant, finish: number, night: boolean): HTMLCanvasElement {
  const key = `${PLUSH_ATLAS.id}:${variant}:${finish}:${night}`
  const existing = bitmaps.get(key)
  if (existing) return existing
  const image = artwork?.get(PLUSH_ATLAS.id)
  if (!image) throw new Error('Plush artwork requires the loaded scenery atlas')
  const size = SCENERY_SPRITE_SIZE
  return retainBitmap(key, image, (variant - 1) * size, 0, context => {
    const pixels = context.getImageData(0, 0, size, size)
    paintPlushPixels(pixels.data, finish)
    context.putImageData(pixels, 0, 0)
    if (night) tintSceneryCell(context)
  })
}

function tintSceneryCell(context: CanvasRenderingContext2D): void {
  context.globalCompositeOperation = 'source-atop'
  context.fillStyle = SCENERY_NIGHT_TINT
  context.fillRect(0, 0, SCENERY_SPRITE_SIZE, SCENERY_SPRITE_SIZE)
}

function retainBitmap(
  key: string, image: CanvasImageSource, x: number, y: number, prepare?: (context: CanvasRenderingContext2D) => void,
): HTMLCanvasElement {
  const size = SCENERY_SPRITE_SIZE
  const { canvas, context } = createArtCanvas(size)
  context.drawImage(image, x, y, size, size, 0, 0, size, size)
  prepare?.(context)
  // Bound the cache for canopy crops and overlapping editor taps.
  if (bitmaps.size >= SCENERY_BITMAP_CACHE_LIMIT) {
    const oldest = bitmaps.keys().next().value
    if (oldest !== undefined) bitmaps.delete(oldest)
  }
  bitmaps.set(key, canvas)
  return canvas
}
