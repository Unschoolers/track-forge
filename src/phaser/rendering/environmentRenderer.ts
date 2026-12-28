import { filterStaticWorldTexture } from './staticWorldFiltering'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { paintWetGround } from '@/presentation/environments/wetGroundArt'
import { groundFrame } from '@/presentation/environments/daylightArt'
import type Phaser from 'phaser'
import type { RaceSun } from './raceSun'
import { EditorGroundOverview } from './editorGroundOverview'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS, type GroundTile, type GroundViewport, visibleGroundTilesForViewport } from '@/presentation/environments/groundTexture'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { getEnvironmentBitmapArt, getSnowGroundArt } from '@/presentation/environments/meadowBitmapArt'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { ATLAS_GUTTER, drawAtlasTile, registerRaceAtlasFrames, type RaceAtlasTextureManager } from './raceBitmapAtlas'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { SNOW_REPEAT_WORLD_SIZE } from '@/presentation/environments/snowGround'
import { raceTileVisibility } from './raceTileVisibility'
import type { TexturePaint } from '@/domain/track/texturePaint'
import { GroundPaintRenderer } from './groundPaintRenderer'

export type GroundTextureManager = Pick<Phaser.Textures.TextureManager, 'exists' | 'addCanvas'>

function baseTextureKey(environmentId: TrackEnvironmentId, night: boolean): string {
  return `trackforge-${environmentId}-hd-base-${night ? 'night' : 'day'}`
}

function ensureBase(textures: GroundTextureManager, environmentId: TrackEnvironmentId, night: boolean, lowQuality: boolean) {
  const base = lowQuality ? undefined : getEnvironmentBitmapArt(environmentId, night)?.highResolutionGround
  const key = baseTextureKey(environmentId, night)
  if (base && !textures.exists(key)) {
    const texture = textures.addCanvas(key, base)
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

export type GroundAtlasTextures = GroundTextureManager & RaceAtlasTextureManager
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
  const texture = textures.addCanvas(key, canvas)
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

function groundAtlasKey(textures: GroundAtlasTextures, environment: TrackEnvironmentId, night: boolean, lowQuality: boolean, wet: boolean) {
  const work = prepareGroundAtlas(textures, environment, night, lowQuality, wet)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

/** Reuses a bounded pool of sprites backed by shared baked tile textures. */
export class GroundTextureRenderer {
  private key: string | undefined
  private activeSheet: string | undefined
  private paintRenderer: GroundPaintRenderer | undefined
  private readonly images: Phaser.GameObjects.Image[] = []
  private readonly baseImages: Phaser.GameObjects.Image[] = []

  private readonly overview: EditorGroundOverview | undefined

  constructor(private readonly scene: Phaser.Scene, preserveEditorOverview = false, private readonly sun?: RaceSun, private readonly surface: SurfaceWeathering = 'none',
    private readonly atlasTextures?: GroundAtlasTextures) {
    if (preserveEditorOverview || surface === 'snow') this.overview = new EditorGroundOverview(scene)
  }

  destroy(): void {
    this.overview?.destroy()
    this.paintRenderer?.destroy()
    if (!this.atlasTextures || !this.activeSheet) return
    if (idleSheets.has(this.atlasTextures)) this.atlasTextures.remove(this.activeSheet)
    else idleSheets.set(this.atlasTextures, this.activeSheet)
    this.activeSheet = undefined
  }

  private bindGroundSheet(environment: TrackEnvironmentId, night: boolean, lowQuality: boolean) {
    const textures = this.atlasTextures
    if (!textures) return undefined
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
    this.renderPaint(view, night, environmentId, paint)
    const tiles = visibleGroundTilesForViewport(view)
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

  private renderPaint(view: GroundViewport, night: boolean, environmentId: TrackEnvironmentId, paint: TexturePaint | undefined): void {
    if (environmentId === 'grass' && paint?.length) {
      this.paintRenderer ??= new GroundPaintRenderer(this.scene, this.surface === 'wet')
      this.paintRenderer.render(view, paint, night)
      return
    }
    if (!this.paintRenderer) return
    this.paintRenderer.destroy()
    this.paintRenderer = undefined
  }

  private cullRaceTiles(view: GroundViewport, count: number, base: boolean): void {
    this.cullImages(this.images, count, raceTileVisibility(view, VARIANT_SIZE))
    if (base) this.cullImages(this.baseImages, count, raceTileVisibility(view, GROUND_TILE_SIZE))
  }

  private cullImages(images: readonly Phaser.GameObjects.Image[], count: number, inView: (x: number, y: number) => boolean): void {
    for (let index = 0; index < count; index++) {
      const image = images[index]
      if (!image) continue
      const visible = inView(image.x, image.y)
      if (visible !== image.visible) image.setVisible(visible)
    }
  }

  private renderGroundTiles(tiles: readonly GroundTile[], environmentId: TrackEnvironmentId, night: boolean, lowQuality: boolean, base: boolean): void {
    const first = tiles[0]
    const last = tiles.at(-1)
    const key = first && last ? `${environmentId}:${night}:${base}:${first.x},${first.y}:${last.x},${last.y}` : `${environmentId}:${night}:fallback`
    if (this.key === key) return
    const sheet = first && this.bindGroundSheet(environmentId, night, lowQuality)
    tiles.forEach((tile, index) => {
      const frame = groundFrame(tile, night)
      const textureKey = sheet ?? ensureGroundTexture(this.scene.textures, environmentId, frame, night, lowQuality)
      if (base) {
        const baseKey = baseTextureKey(environmentId, night)
        const renderedKey = this.sun?.texture(baseKey, 'ground') ?? baseKey
        let ground = this.baseImages[index]
        if (!ground) {
          ground = this.scene.add.image(0, 0, renderedKey).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground - 1)
          this.baseImages.push(ground)
        }
        ground.setTexture(renderedKey)
        ground.setDisplaySize(GROUND_TILE_SIZE, GROUND_TILE_SIZE)
        ground.setPosition(tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
        if (!this.atlasTextures) ground.setVisible(true)
      }
      let image = this.images[index]
      if (!image) {
        image = this.scene.add.image(0, 0, textureKey).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground)
        this.images.push(image)
      }
      image.setTexture(textureKey, sheet ? String(frame) : undefined)
      image.setPosition(tile.x * GROUND_TILE_SIZE - GRASS_TILE_PADDING, tile.y * GROUND_TILE_SIZE - GRASS_TILE_PADDING)
      if (!this.atlasTextures) image.setVisible(true)
    })
    for (let i = tiles.length; i < this.images.length; i++) this.images[i]?.setVisible(false)
    for (let i = base ? tiles.length : 0; i < this.baseImages.length; i++) this.baseImages[i]?.setVisible(false)
    // Commit only after all textures and images were updated. If a GPU or
    // texture failure interrupts rendering, retry the same window next frame.
    this.key = key
  }
}
