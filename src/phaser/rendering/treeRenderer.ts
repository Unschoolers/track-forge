import { TREE_SIZE, sceneryScale, sceneryRotation, scenerySquareHalfExtent } from '@/domain/track/sceneryTransform'
import type Phaser from 'phaser'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type { Tree, Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { getMeadowBitmapArt, type MeadowBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { getSceneryAtlas, SCENERY_SPRITE_SIZE, treeSpriteKind, raceTreeSpriteKind, treeAppearanceRandom, type TreeSpriteKind, type SceneryAtlasSource } from '@/presentation/environments/sceneryBitmapArt'
import { drawTreeEllipse, ElevatedTrees } from './elevatedTrees'
import type { MeadowElevation } from './meadowElevation'
import { registerSceneryAtlas } from './sceneryAtlasTexture'
import { registerShadowAtlas, SHADOW_FRAME_SIZE } from './sceneryShadowAtlas'
import type { TreeSeason } from '@/domain/track/treeSeason'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import {
  projectSunShadow,
  projectSunShadowOntoTerrain,
  WORLD_LIGHTING,
} from '@/phaser/rendering/lighting'

export type TreeLayer = 'shadow' | 'canopy' | 'highlight'

export interface TreePrimitive {
  readonly layer: TreeLayer
  readonly x: number
  readonly y: number
  readonly radiusX: number
  readonly radiusY: number
  readonly color: number
  readonly alpha: number
  readonly baseHeight: number
  readonly rotation?: number
  readonly season?: TreeSeason
  readonly artwork?: TreeSpriteKind
}

export interface TreeViewBounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

const TREE_CANOPY_HEIGHT = 12

const TREE_COLORS = {
  day: {
    shadow: 0x000000,
    canopy: 0x174b2b,
    highlight: 0x2b884a,
  },
  night: {
    shadow: 0x000000,
    canopy: 0x0b2116,
    highlight: 0x174a2c,
  },
} as const

const NIGHT_PROJECTION = .45
const DIAMETER = 2
const CANOPY_DEPTH_OFFSET = .01
const CANOPY_SHADOW_SCALE = .94
const CANOPY_SHADOW_RELIEF = .25
const SHADOW_OPACITY = { day: .35, night: .13, ellipse: .30 }
const TREE_REFERENCE_SIZE = 34

type TreeArtworkSelector = (tree: Tree) => TreeSpriteKind

interface TreePresentationOptions {
  readonly bitmapShadow?: boolean
  readonly artworkFor?: TreeArtworkSelector
}

function treeOrientation(tree: Tree, rotation: number, artworkFor?: TreeArtworkSelector) {
  return {
    rotation,
    ...(tree.season ? { season: tree.season } : {}),
    ...(artworkFor ? { artwork: artworkFor(tree) } : {}),
  }
}

function treeShade(size: number, bitmap: boolean, night: boolean) {
  if (bitmap) {
    const radius = size * CANOPY_SHADOW_SCALE / DIAMETER
    return { radiusX: radius, radiusY: radius, alpha: SHADOW_OPACITY.day }
  }
  const scale = size / TREE_REFERENCE_SIZE
  return { radiusX: 14 * scale, radiusY: 7 * scale, alpha: night ? SHADOW_OPACITY.night : SHADOW_OPACITY.ellipse }
}

function treeShadowCenter(
  tree: Tree, height: number, baseHeight: number, terrain: TerrainSurface | undefined, projectionScale: number,
): Vector2 {
  return terrain
    ? projectSunShadowOntoTerrain(tree, baseHeight + height, terrain, projectionScale).point
    : projectSunShadow(tree, height, projectionScale)
}

function treeInView(
  tree: Tree, shadow: Vector2, shade: Pick<TreePrimitive, 'radiusX' | 'radiusY'>, bounds: TreeViewBounds, bitmap: boolean,
): boolean {
  const extent = scenerySquareHalfExtent(TREE_SIZE / DIAMETER, tree)
  const maskExtent = extent * CANOPY_SHADOW_SCALE
  return intersectsEllipse(tree.x, tree.y, extent, extent, bounds) || intersectsEllipse(
    shadow.x, shadow.y, bitmap ? maskExtent : shade.radiusX, bitmap ? maskExtent : shade.radiusY, bounds,
  )
}

/**
 * Builds renderer-neutral scenery primitives. Keeping this pure lets editor
 * and race scenes share the exact same tree shape, lighting, and scale.
 * Bounds are optional because callers with moving cameras must refresh the
 * presentation when the viewport moves; omitting them always renders safely.
 */
export function buildTreePresentation(
  trees: readonly Tree[],
  night: boolean,
  terrainSurface?: TerrainSurface,
  viewBounds?: TreeViewBounds,
  { bitmapShadow = false, artworkFor }: TreePresentationOptions = {},
): readonly TreePrimitive[] {
  const colors = night ? TREE_COLORS.night : TREE_COLORS.day
  const shadowScale = night ? NIGHT_PROJECTION : 1
  const projectedBitmapShadow = bitmapShadow && !night
  const shadows: TreePrimitive[] = []
  const canopies: TreePrimitive[] = []
  const highlights: TreePrimitive[] = []

  for (const tree of trees) {
    const size = TREE_SIZE * sceneryScale(tree)
    const factor = size / TREE_REFERENCE_SIZE
    const rotation = sceneryRotation(tree)
    const orientation = treeOrientation(tree, rotation, artworkFor)
    const baseHeight = terrainSurface?.heightAt(tree) ?? 0
    // The opaque lower branches start close to the trunk, so the visible
    // silhouette overlaps the crown footprint while casting down-sun.
    const height = projectedBitmapShadow ? size * CANOPY_SHADOW_RELIEF : TREE_CANOPY_HEIGHT * factor
    const shadow = treeShadowCenter(tree, height, baseHeight, terrainSurface, shadowScale)
    const shade = treeShade(size, projectedBitmapShadow, night)
    if (viewBounds && !treeInView(tree, shadow, shade, viewBounds, projectedBitmapShadow)) continue
    shadows.push({
      layer: 'shadow',
      x: shadow.x,
      y: shadow.y,
      ...shade,
      ...orientation,
      color: colors.shadow,
      baseHeight,
    })
    canopies.push({
      layer: 'canopy',
      x: tree.x,
      y: tree.y,
      radiusX: size / 2,
      radiusY: size / 2,
      ...orientation,
      color: colors.canopy,
      alpha: 1,
      baseHeight,
    })
    highlights.push({
      layer: 'highlight',
      x: tree.x + (-4 * Math.cos(rotation) + 5 * Math.sin(rotation)) * factor,
      y: tree.y + (-4 * Math.sin(rotation) - 5 * Math.cos(rotation)) * factor,
      radiusX: 10 * factor,
      radiusY: 10 * factor,
      color: colors.highlight,
      alpha: 1,
      baseHeight,
    })
  }

  return [...shadows, ...canopies, ...highlights]
}

function intersectsEllipse(
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  bounds: TreeViewBounds,
): boolean {
  return x + radiusX >= bounds.left && x - radiusX <= bounds.right &&
    y + radiusY >= bounds.top && y - radiusY <= bounds.bottom
}

const MAX_GPU_TREE_BATCH = 512

const ORIGINAL_CANOPY_TINT = 0xffffff
const TREE_TINT_SALT = 0x7aee
const LEAF_TINTS = {
  spring: Object.values({ original: ORIGINAL_CANOPY_TINT, fresh: 0xe5f7ea, pale: 0xe2e8cc, cool: 0xcfe5f2, warm: 0xffebce }),
  summer: Object.values({ original: ORIGINAL_CANOPY_TINT, fresh: 0xe8f9e3, olive: 0xe6e4b9, cool: 0xc9e6f0, warm: 0xffebc9, shade: 0xd1ded4 }),
  autumn: Object.values({ original: ORIGINAL_CANOPY_TINT, gold: 0xf6f3dd, ember: 0xe9d1c5, cool: 0xd9e3f2, warm: 0xf7e5d3 }),
  winter: Object.values({ original: ORIGINAL_CANOPY_TINT, cool: 0xf5f7fa, warm: 0xf3f1ee, shade: 0xeceff3 }),
}
const MUTED_TINTS = Object.values({ original: ORIGINAL_CANOPY_TINT, cool: 0xf7f9fb, warm: 0xf8f5f1, shade: 0xeff2f4 })
const CHANNEL = { mask: 0xff, red: 16, green: 8 }
const SHADED_FOLIAGE = { red: .20, green: .14, blue: .08 }

/** World-anchored foliage grading, computed only while building race GPU
 * members. Restrained multiplication keeps the authored seasonal artwork,
 * light direction, wet/snow deposits and alpha silhouette intact. */
export function raceTreeCanopyTint(
  tree: Pick<TreePrimitive, 'x' | 'y' | 'season'>,
  night: boolean,
  material: SurfaceWeathering,
): number {
  const palette = night || material === 'snow' ? MUTED_TINTS : LEAF_TINTS[tree.season ?? 'summer']
  return palette[Math.floor(treeAppearanceRandom(tree, TREE_TINT_SALT) * palette.length)] ?? ORIGINAL_CANOPY_TINT
}

type CanopyLighting = Pick<Phaser.Types.GameObjects.SpriteGPULayer.Member,
  'tintTopLeft' | 'tintTopRight' | 'tintBottomLeft' | 'tintBottomRight'>

function shadeCanopyTint(tint: number, projection: number): number {
  const shade = Math.max(0, projection) / Math.SQRT2
  const red = Math.round((tint >> CHANNEL.red) * (1 - SHADED_FOLIAGE.red * shade))
  const green = Math.round(((tint >> CHANNEL.green) & CHANNEL.mask) * (1 - SHADED_FOLIAGE.green * shade))
  const blue = Math.round((tint & CHANNEL.mask) * (1 - SHADED_FOLIAGE.blue * shade))
  return (red << CHANNEL.red) | (green << CHANNEL.green) | blue
}

/** Shade the down-sun side, compensating for the authored sprite rotation.
 * The native layer already stores four corner tints per member. */
function raceTreeCanopyLighting(tree: TreePrimitive, night: boolean, material: SurfaceWeathering): CanopyLighting {
  const tint = raceTreeCanopyTint(tree, night, material)
  if (night || material === 'snow') {
    return { tintTopLeft: tint, tintTopRight: tint, tintBottomLeft: tint, tintBottomRight: tint }
  }
  const angle = tree.rotation ?? 0
  const { x, y } = WORLD_LIGHTING.sunShadowDirection
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const localX = x * cos + y * sin
  const localY = y * cos - x * sin
  return {
    tintTopLeft: shadeCanopyTint(tint, -localX - localY),
    tintTopRight: shadeCanopyTint(tint, localX - localY),
    tintBottomLeft: shadeCanopyTint(tint, -localX + localY),
    tintBottomRight: shadeCanopyTint(tint, localX + localY),
  }
}

/** Race canopies share one native GPU batch per bounded chunk. */
export function renderStaticTreeCanopies(
  scene: Phaser.Scene,
  texture: string,
  width: number,
  { height, depth, canopies, frameFor = () => '__BASE', lightingFor, elevated }: {
    height: number
    depth: number
    canopies: readonly TreePrimitive[]
    frameFor?: ((tree: TreePrimitive) => string) | undefined
    lightingFor?: ((tree: TreePrimitive) => CanopyLighting) | undefined
    elevated?: ElevatedTrees | undefined
  },
): void {
  for (let start = 0; start < canopies.length; start += MAX_GPU_TREE_BATCH) {
    const chunk = canopies.slice(start, start + MAX_GPU_TREE_BATCH)
    const layer = scene.add.spriteGPULayer(texture, chunk.length).setDepth(depth)
    for (const tree of chunk) {
      const index = layer.memberCount
      const member = {
        x: tree.x, y: tree.y, frame: frameFor(tree),
        originX: 0.5, originY: 0.5, scaleX: tree.radiusX * 2 / width, scaleY: tree.radiusY * 2 / height,
        rotation: tree.rotation ?? 0, ...(tree.alpha === 1 ? {} : { alpha: tree.alpha }),
        ...lightingFor?.(tree),
      }
      layer.addMember(member)
      if (elevated && layer.memberCount > index) elevated.trackMember(tree, member, layer, index)
    }
  }
}

const treeArtworkFor = (item: TreePrimitive) => item.artwork ?? treeSpriteKind(item.season)
const treeSprites = new WeakMap<Phaser.GameObjects.Graphics, Phaser.GameObjects.Image[]>()

function renderStaticTreeShadows(
  graphics: Phaser.GameObjects.Graphics, primitives: readonly TreePrimitive[],
  shadowTexture: string | undefined, elevated: ElevatedTrees | undefined,
): void {
  const shadows = primitives.filter(item => item.layer === 'shadow')
  if (shadowTexture) {
    renderStaticTreeCanopies(graphics.scene, shadowTexture, SHADOW_FRAME_SIZE, {
      height: SHADOW_FRAME_SIZE, depth: graphics.depth, canopies: shadows, frameFor: treeArtworkFor, elevated,
    })
  } else {
    for (const shadow of shadows) {
      if (!elevated?.trackEllipse(graphics, shadow)) drawTreeEllipse(graphics, shadow)
    }
  }
}

function renderStaticTreePresentation(
  graphics: Phaser.GameObjects.Graphics,
  canopyGraphics: Phaser.GameObjects.Graphics,
  texture: string,
  { atlas, bitmap, primitives, frameFor, shadowTexture, lightingFor, elevation }: {
    atlas: SceneryAtlasSource | undefined
    bitmap: MeadowBitmapArt['tree'] | undefined
    primitives: readonly TreePrimitive[]
    frameFor: (item: TreePrimitive) => string
    lightingFor: (item: TreePrimitive) => CanopyLighting
    shadowTexture?: string | undefined
    elevation?: MeadowElevation | undefined
  },
): ((view: GroundViewport) => void) | undefined {
  const elevated = elevation ? new ElevatedTrees(elevation) : undefined
  renderStaticTreeShadows(graphics, primitives, shadowTexture, elevated)
  renderStaticTreeCanopies(graphics.scene, texture,
    atlas ? SCENERY_SPRITE_SIZE : bitmap?.width ?? SCENERY_SPRITE_SIZE,
    { height: atlas ? SCENERY_SPRITE_SIZE : bitmap?.height ?? SCENERY_SPRITE_SIZE,
    depth: canopyGraphics.depth + CANOPY_DEPTH_OFFSET, canopies: primitives.filter(item => item.layer === 'canopy'), frameFor, lightingFor, elevated })
  return elevated?.updateForViewport()
}

function renderDynamicTreePresentation(
  graphics: Phaser.GameObjects.Graphics,
  canopyGraphics: Phaser.GameObjects.Graphics,
  texture: string | undefined,
  primitives: readonly TreePrimitive[],
  { frameFor, shadowTexture }: {
    frameFor: (item: TreePrimitive) => string
    shadowTexture?: string | undefined
  },
): void {
  const sprites = treeSprites.get(graphics) ?? []
  for (const sprite of sprites) sprite.setVisible(false)
  let shown = 0
  for (const primitive of primitives) {
    if (texture && primitive.layer === 'highlight') continue
    const shadow = primitive.layer === 'shadow'
    const imageTexture = shadow ? shadowTexture : texture
    const target = shadow ? graphics : canopyGraphics
    if (!imageTexture) {
      drawTreeEllipse(target, primitive)
      continue
    }
    const frame = shadow ? treeArtworkFor(primitive) : frameFor(primitive)
    const depth = target.depth + Number(!shadow) * CANOPY_DEPTH_OFFSET
    shown = renderTreeImage(graphics, sprites, shown, primitive, { texture: imageTexture, frame, depth })
  }
  treeSprites.set(graphics, sprites)
  // Keep only currently authored trees; no growing sprite pool after deletes.
  for (const sprite of sprites.splice(shown)) sprite.destroy()
}

function renderTreeImage(
  graphics: Phaser.GameObjects.Graphics,
  sprites: Phaser.GameObjects.Image[],
  shown: number,
  primitive: TreePrimitive,
  { texture, frame, depth }: { texture: string; frame: string; depth: number },
): number {
  let sprite = sprites[shown]
  if (!sprite) {
    sprite = graphics.scene.add.image(primitive.x, primitive.y, texture, frame)
    sprites.push(sprite)
  }
  sprite.setTexture(texture, frame).setPosition(primitive.x, primitive.y).setDepth(depth)
    .setDisplaySize(primitive.radiusX * 2, primitive.radiusY * 2).setRotation(primitive.rotation ?? 0)
    .setAlpha(primitive.alpha).setVisible(true)
  return shown + 1
}

/** Releases the image sprites owned by a graphics layer before its scene ends. */
export function destroyTreeSprites(graphics: Phaser.GameObjects.Graphics): void {
  const sprites = treeSprites.get(graphics)
  if (!sprites) return
  for (const sprite of sprites) sprite.destroy()
  treeSprites.delete(graphics)
}

function registerTreeTextures(
  scene: Phaser.Scene,
  { hasCanopies, atlas, bitmap, night, material }: {
    hasCanopies: boolean
    atlas: SceneryAtlasSource | undefined
    bitmap: MeadowBitmapArt['tree'] | undefined
    night: boolean
    material: SurfaceWeathering
  },
): { texture: string | undefined; shadowTexture: string | undefined } {
  let texture: string | undefined
  if (hasCanopies && atlas) {
    texture = registerSceneryAtlas(scene, atlas, night, material)
  } else if (hasCanopies && bitmap) {
    texture = `trackforge-meadow-tree-${night ? 'night' : 'day'}`
    if (!scene.textures.exists(texture) && !scene.textures.addCanvas(texture, bitmap)) {
      throw new Error('Could not register tree artwork')
    }
  }
  const shadowTexture = hasCanopies && !night && atlas ? registerShadowAtlas(scene, atlas) : undefined
  return { texture, shadowTexture }
}

function treeTextureSources(trees: readonly Tree[], environment: TrackEnvironmentId, night: boolean) {
  const atlas = trees.length ? getSceneryAtlas('tree', night) : undefined
  const bitmap = !atlas && environment === 'grass' ? getMeadowBitmapArt(night)?.tree : undefined
  return { atlas, bitmap }
}

interface TreeRenderOptions {
  terrainSurface?: TerrainSurface | undefined
  environment?: TrackEnvironmentId | undefined
  viewBounds?: TreeViewBounds | undefined
  staticGpuBatch?: boolean | undefined
  canopyGraphics?: Phaser.GameObjects.Graphics | undefined
  material?: SurfaceWeathering | undefined
  artworkFor?: TreeArtworkSelector | undefined
  elevation?: MeadowElevation | undefined
}

export function renderTrees(
  graphics: Phaser.GameObjects.Graphics, trees: readonly Tree[], night: boolean, options: TreeRenderOptions = {},
): ((view: GroundViewport) => void) | undefined {
  const { terrainSurface, environment = 'grass', viewBounds, canopyGraphics = graphics, material = 'none', artworkFor = raceTreeSpriteKind } = options
  graphics.clear()
  if (canopyGraphics !== graphics) canopyGraphics.clear()
  const { atlas, bitmap } = treeTextureSources(trees, environment, night)
  const primitives = buildTreePresentation(trees, night, terrainSurface, viewBounds, atlas && { bitmapShadow: true, artworkFor })
  const hasCanopies = primitives.some(item => item.layer === 'canopy')
  const { texture, shadowTexture } = registerTreeTextures(graphics.scene, {
    hasCanopies, atlas, bitmap, night, material,
  })
  const frameFor = atlas ? treeArtworkFor : () => '__BASE'
  if (texture && options.staticGpuBatch) {
    return renderStaticTreePresentation(graphics, canopyGraphics, texture, {
      atlas, bitmap, primitives, frameFor, shadowTexture,
      elevation: environment === 'grass' ? options.elevation : undefined,
      lightingFor: item => raceTreeCanopyLighting(item, night, material),
    })
  }
  renderDynamicTreePresentation(graphics, canopyGraphics, texture, primitives, { frameFor, shadowTexture })
  return undefined
}
