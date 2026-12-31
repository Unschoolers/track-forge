import { filterStaticWorldTexture } from './staticWorldFiltering'
import { registerCanvasFrame } from './canvasFrame'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { paintWetGround } from '@/presentation/environments/wetGroundArt'
import { groundFrame } from '@/presentation/environments/daylightArt'
import type Phaser from 'phaser'
import type { RaceSun } from './raceSun'
import { EditorGroundOverview, type GroundRepeatSource } from './editorGroundOverview'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS, type GroundTile, type GroundViewport, visibleGroundTilesForViewport } from '@/presentation/environments/groundTexture'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { getEnvironmentBitmapArt, getSnowGroundArt } from '@/presentation/environments/meadowBitmapArt'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { ATLAS_GUTTER, drawAtlasTile, registerRaceAtlasFrames, type RaceAtlasTextureManager } from './raceBitmapAtlas'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { SNOW_REPEAT_WORLD_SIZE } from '@/presentation/environments/snowGround'
import { raceTileVisibility } from './raceTileVisibility'
import { textureMaterialsForEnvironment, type TexturePaint } from '@/domain/track/texturePaint'
import { discardGroundPreview, preparePaintedGround, takePaintedGround, type PaintedGroundAtlas } from './paintedGroundAtlas'
import { GroundPaintRenderer } from './groundPaintRenderer'

export type GroundTextureManager = Pick<Phaser.Textures.TextureManager, 'exists' | 'addCanvas'>
export type GroundAtlasTextures = GroundTextureManager & RaceAtlasTextureManager
const NO_GROUND_TILES: readonly GroundTile[] = []

function baseTextureKey(environmentId: TrackEnvironmentId, night: boolean): string {
  return `trackforge-${environmentId}-hd-base-${night ? 'night' : 'day'}`
}

function ensureBase(textures: GroundTextureManager | GroundAtlasTextures, environmentId: TrackEnvironmentId, night: boolean, lowQuality: boolean) {
  const base = lowQuality ? undefined : getEnvironmentBitmapArt(environmentId, night)?.highResolutionGround
  const key = baseTextureKey(environmentId, night)
  if (base && !textures.exists(key)) {
    // The immutable HD base never serves pixel queries. Keep the legacy
    // registration path for lightweight managers without frame creation.
    const texture = 'create' in textures
      ? registerCanvasFrame(textures, key, base).texture
      : textures.addCanvas(key, base)
    if (night) filterStaticWorldTexture(texture)
  }
  return Boolean(base)
}

export function ensureGroundTexture(
  textures: GroundTextureManager,
  environmentId: TrackEnvironmentId,
  variant: number,
  night: boolean,
  lowQuality = false,
): string {
  const base = ensureBase(textures, environmentId, night, lowQuality)
  const key = `trackforge-${environmentId}-${variant}-${night ? 'night' : 'day'}${base ? '-overlay' : ''}`
  if (!textures.exists(key)) {
    textures.addCanvas(key, getEnvironmentTileImage(environmentId, variant, night, base))
  }
  return key
}

// The single race scene keeps its current sheet. A flyover or rematch can
// retain one idle sheet without accumulating every environment and lighting.
const idleSheets = new WeakMap<GroundAtlasTextures, string>()
const GROUND_COLUMNS = 4
const VARIANT_SIZE = GROUND_TILE_SIZE + 2 * GRASS_TILE_PADDING
const STRIDE = VARIANT_SIZE + 2 * ATLAS_GUTTER

/** Keep the overlapping decorations in painter order. Mobile WebGL can
 * draw them in one batch when every variant uses the same backing texture. */
export function* prepareGroundAtlas(textures: GroundAtlasTextures, environment: TrackEnvironmentId, night: boolean,
  lowQuality = false, wet = false): Generator<void, string, void> {
  const overlay = ensureBase(textures, environment, night, lowQuality)
  const key = `trackforge-${environment}-ground-sheet-${night ? 'night' : 'day'}${overlay ? '-overlay' : ''}${wet ? '-wet' : ''}`
  if (textures.exists(key)) return key
  const canvas = document.createElement('canvas')
  canvas.width = STRIDE * GROUND_COLUMNS
  canvas.height = STRIDE * Math.ceil(GROUND_TILE_VARIANTS / GROUND_COLUMNS)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Cannot prepare ground texture sheet')
  const wetTile = wet ? createWetGroundTile() : undefined
  for (let variant = 0; variant < GROUND_TILE_VARIANTS; variant++) {
    const x = variant % GROUND_COLUMNS * STRIDE + ATLAS_GUTTER
    const y = Math.floor(variant / GROUND_COLUMNS) * STRIDE + ATLAS_GUTTER
    const art = getEnvironmentTileImage(environment, variant, night, overlay)
    const source = wetTile ? paintWetGroundTile(wetTile, art, { environment, variant, night }) : art
    drawAtlasTile(context, source, x, y, VARIANT_SIZE)
    yield
  }
  registerGroundSheet(textures, key, canvas)
  return key
}

function registerGroundSheet(textures: GroundAtlasTextures, key: string, canvas: HTMLCanvasElement): void {
  // Race creation can complete a sheet while a flyover is still preparing it.
  if (textures.exists(key)) return
  // Phaser's sheet parser creates the base frame and numbered variants.
  const texture = textures.create(key, canvas)
  if (!texture) throw new Error('Cannot register ground texture sheet')
  try {
    registerRaceAtlasFrames(textures, texture, VARIANT_SIZE, GROUND_TILE_VARIANTS)
  } catch (error) {
    textures.remove(key)
    throw error
  }
  const previous = idleSheets.get(textures)
  if (previous && previous !== key) textures.remove(previous)
  idleSheets.set(textures, key)
}

function createWetGroundTile(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = VARIANT_SIZE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Cannot prepare wet ground tile')
  return context
}

function paintWetGroundTile(context: CanvasRenderingContext2D, art: HTMLCanvasElement,
  tile: { environment: TrackEnvironmentId; variant: number; night: boolean }): HTMLCanvasElement {
  context.clearRect(0, 0, VARIANT_SIZE, VARIANT_SIZE)
  context.drawImage(art, 0, 0)
  paintWetGround(context, { ...tile, left: GRASS_TILE_PADDING, top: GRASS_TILE_PADDING })
  return context.canvas
}

export function* prepareRaceGround(textures: GroundAtlasTextures, environment: TrackEnvironmentId, night: boolean,
  { lowQuality, wet, paint }: { lowQuality: boolean; wet: boolean; paint: TexturePaint | undefined }): Generator<void, void, void> {
  if (supportsGroundPaint(environment) && paint?.length) {
    const hd = ensureBase(textures, environment, night, lowQuality)
    yield* preparePaintedGround(textures, { paint, night, hd, wet, environment })
    return
  }
  discardGroundPreview(textures)
  yield* prepareGroundAtlas(textures, environment, night, lowQuality, wet)
}

function supportsGroundPaint(environment: TrackEnvironmentId): boolean {
  return textureMaterialsForEnvironment(environment).length > 0
}

function groundAtlasKey(textures: GroundAtlasTextures, environment: TrackEnvironmentId, night: boolean, lowQuality: boolean, wet: boolean) {
  const work = prepareGroundAtlas(textures, environment, night, lowQuality, wet)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

/** Reuses a bounded pool of sprites backed by shared baked tile textures. */
export class GroundTextureRenderer {
  private readonly bounds = { left: 0, top: 0, right: 0, bottom: 0 }
  private binding: { tiles: readonly GroundTile[]; environmentId: TrackEnvironmentId; night: boolean; base: boolean } | undefined
  private activeSheet: string | undefined
  private racePaint: { source: TexturePaint; atlas: PaintedGroundAtlas; night: boolean; lowQuality: boolean; environment: TrackEnvironmentId } | undefined
  private paintRenderer: GroundPaintRenderer | undefined
  private readonly images: Phaser.GameObjects.Image[] = []
  private readonly baseImages: Phaser.GameObjects.Image[] = []

  private readonly overview: EditorGroundOverview | undefined
  private editorGroundReplacement: GroundRepeatSource | undefined

  constructor(private readonly scene: Phaser.Scene, preserveEditorOverview = false, private readonly sun?: RaceSun, private readonly surface: SurfaceWeathering = 'none',
    private readonly atlasTextures?: GroundAtlasTextures) {
    if (preserveEditorOverview || surface === 'snow') this.overview = new EditorGroundOverview(scene)
  }

  setEditorGroundReplacement(replacement: GroundRepeatSource | undefined): void {
    this.editorGroundReplacement = replacement
  }

  destroy(): void {
    this.overview?.destroy()
    this.paintRenderer?.destroy()
    this.racePaint?.atlas.destroy()
    this.racePaint = undefined
    if (!this.atlasTextures || !this.activeSheet) return
    if (idleSheets.has(this.atlasTextures)) this.atlasTextures.remove(this.activeSheet)
    else idleSheets.set(this.atlasTextures, this.activeSheet)
    this.activeSheet = undefined
  }

  private bindGroundSheet(environment: TrackEnvironmentId, night: boolean, lowQuality: boolean) {
    const textures = this.atlasTextures
    if (!textures || this.racePaint) return undefined
    const key = groundAtlasKey(textures, environment, night, lowQuality, this.surface === 'wet')
    if (key !== this.activeSheet) {
      if (this.activeSheet) textures.remove(this.activeSheet)
      if (idleSheets.get(textures) === key) idleSheets.delete(textures)
      this.activeSheet = key
    }
    return key
  }

  render(view: GroundViewport, night: boolean, environmentId: TrackEnvironmentId = 'grass', lowQuality = false, paint?: TexturePaint): void {
    if (this.surface === 'snow') {
      this.overview?.render(view, environmentId, night, undefined, { canvas: getSnowGroundArt(night), worldSize: SNOW_REPEAT_WORLD_SIZE })
      return
    }
    this.updatePaint(view, environmentId, night, lowQuality, paint)
    if (this.editorGroundReplacement && this.overview) {
      this.overview.render(view, environmentId, night, undefined, this.editorGroundReplacement)
      this.renderGroundTiles(NO_GROUND_TILES, environmentId, night, lowQuality, false)
      return
    }
    this.renderEnvironmentTiles(view, environmentId, night, lowQuality)
  }

  private renderEnvironmentTiles(view: GroundViewport, environmentId: TrackEnvironmentId, night: boolean, lowQuality: boolean) {
    const tiles = this.visibleTiles(view)
    const base = lowQuality ? undefined : getEnvironmentBitmapArt(environmentId, night)?.highResolutionGround
    if (tiles.length === 0 && this.overview) {
      this.overview.render(view, environmentId, night, base)
    } else {
      this.overview?.hide()
    }
    this.renderGroundTiles(tiles, environmentId, night, lowQuality, Boolean(base))
    if (this.atlasTextures && tiles.length) {
      this.cullRaceTiles(view, tiles.length, Boolean(base))
    }
  }

  private visibleTiles(view: GroundViewport) {
    return visibleGroundTilesForViewport(view, this.binding?.tiles, this.bounds)
  }

  private updatePaint(view: GroundViewport, environmentId: TrackEnvironmentId, night: boolean, lowQuality: boolean, paint?: TexturePaint): void {
    const activePaint = supportsGroundPaint(environmentId) && paint?.length ? paint : undefined
    if (this.atlasTextures) this.bindRacePaint(this.atlasTextures, activePaint, night, lowQuality, environmentId)
    else this.renderPaint(view, night, activePaint, environmentId)
  }

  private bindRacePaint(textures: GroundAtlasTextures, paint: TexturePaint | undefined, night: boolean, lowQuality: boolean, environment: TrackEnvironmentId) {
    const bound = this.racePaint
    if (!paint && !bound) return
    if (bound && bound.source === paint && bound.night === night && bound.lowQuality === lowQuality && bound.environment === environment) return
    this.binding = undefined
    bound?.atlas.destroy()
    this.racePaint = undefined
    if (paint) {
      const hd = ensureBase(textures, environment, night, lowQuality)
      const atlas = takePaintedGround(textures, { paint, night, hd, wet: this.surface === 'wet', environment })
      this.racePaint = { source: paint, atlas, night, lowQuality, environment }
    }
  }

  private renderPaint(view: GroundViewport, night: boolean, paint: TexturePaint | undefined, environment: TrackEnvironmentId): void {
    if (paint) {
      this.paintRenderer ??= new GroundPaintRenderer(this.scene, this.surface === 'wet')
      this.paintRenderer.render(view, paint, night, environment)
      return
    }
    if (!this.paintRenderer) return
    this.paintRenderer.destroy()
    this.paintRenderer = undefined
  }

  private cullRaceTiles(view: GroundViewport, count: number, base: boolean): void {
    if (this.racePaint) {
      // The baked decoration and its base have exactly the same footprint.
      this.cullImages(this.images, count, raceTileVisibility(view, GROUND_TILE_SIZE), base ? this.baseImages : undefined)
      return
    }
    this.cullImages(this.images, count, raceTileVisibility(view, VARIANT_SIZE))
    if (base) this.cullImages(this.baseImages, count, raceTileVisibility(view, GROUND_TILE_SIZE))
  }

  private cullImages(images: readonly Phaser.GameObjects.Image[], count: number,
    inView: (x: number, y: number) => boolean, paired?: readonly Phaser.GameObjects.Image[]): void {
    for (let index = 0; index < count; index++) {
      const image = images[index]
      if (!image) continue
      const visible = inView(image.x, image.y)
      if (visible !== image.visible) image.setVisible(visible)
      const base = paired?.[index]
      if (base && visible !== base.visible) base.setVisible(visible)
    }
  }

  private bindBase(tile: GroundTile, index: number, environmentId: TrackEnvironmentId, night: boolean): void {
    const baseKey = baseTextureKey(environmentId, night)
    const renderedKey = this.sun?.texture(baseKey, 'ground') ?? baseKey
    let ground = this.baseImages[index]
    if (!ground) {
      ground = this.scene.add.image(0, 0, renderedKey).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground - 1)
      this.baseImages.push(ground)
    }
    if (ground.texture.key !== renderedKey) ground.setTexture(renderedKey)
    if (ground.displayWidth !== GROUND_TILE_SIZE) ground.setDisplaySize(GROUND_TILE_SIZE, GROUND_TILE_SIZE)
    ground.setPosition(tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
    if (!this.atlasTextures) ground.setVisible(true)
  }

  private standardFrame(tile: GroundTile, environment: TrackEnvironmentId, night: boolean, low: boolean, sheet?: string) {
    const frame = groundFrame(tile, night)
    if (sheet) return { texture: sheet, frame: String(frame) }
    return { texture: ensureGroundTexture(this.scene.textures, environment, frame, night, low), frame: undefined }
  }

  private renderGroundTiles(tiles: readonly GroundTile[], environmentId: TrackEnvironmentId, night: boolean, lowQuality: boolean, base: boolean): void {
    const bound = this.binding
    if (bound?.tiles === tiles && bound.environmentId === environmentId && bound.night === night && bound.base === base) return
    const sheet = tiles[0] && this.bindGroundSheet(environmentId, night, lowQuality)
    tiles.forEach((tile, index) => {
      const painted = this.racePaint?.atlas.frame(tile)
      const { texture: textureKey, frame } = painted ?? this.standardFrame(tile, environmentId, night, lowQuality, sheet)
      if (base) this.bindBase(tile, index, environmentId, night)
      let image = this.images[index]
      if (!image) {
        image = this.scene.add.image(0, 0, textureKey).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground)
        this.images.push(image)
      }
      image.setTexture(textureKey, frame)
      const padding = painted ? 0 : GRASS_TILE_PADDING
      if (this.atlasTextures) {
        const size = painted ? GROUND_TILE_SIZE : VARIANT_SIZE
        image.setDisplaySize(size, size)
      }
      image.setPosition(tile.x * GROUND_TILE_SIZE - padding, tile.y * GROUND_TILE_SIZE - padding)
      if (!this.atlasTextures) image.setVisible(true)
    })
    for (let i = tiles.length; i < this.images.length; i++) this.images[i]?.setVisible(false)
    for (let i = base ? tiles.length : 0; i < this.baseImages.length; i++) this.baseImages[i]?.setVisible(false)
    // Commit only after all textures and images were updated. If a GPU or
    // texture failure interrupts rendering, retry the same window next frame.
    this.binding = { tiles, environmentId, night, base }
  }
}
