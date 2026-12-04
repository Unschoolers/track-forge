import type Phaser from 'phaser'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS, groundViewportBounds, visibleGroundTiles, type GroundViewport } from '@/presentation/environments/groundTexture'
import { WORLD_RENDER_DEPTH } from './renderLayers'

export const GROUND_REPEAT_SIZE = GROUND_TILE_SIZE * GROUND_TILE_VARIANTS

/** The ground variant hash repeats every eight tiles in both axes.
 * Include the neighboring padded tiles so the repeating pattern has no cut marks. */
export function bakeGroundRepeat(environment: TrackEnvironmentId, night: boolean, overlayOnly: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = GROUND_REPEAT_SIZE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for editor ground')
  const tiles = visibleGroundTiles({
    left: -GROUND_TILE_SIZE, top: -GROUND_TILE_SIZE,
    right: GROUND_REPEAT_SIZE, bottom: GROUND_REPEAT_SIZE,
  }, (GROUND_TILE_VARIANTS + 2) ** 2)
  for (const tile of tiles) {
    context.drawImage(getEnvironmentTileImage(environment, tile.variant, night, overlayOnly),
      tile.x * GROUND_TILE_SIZE - GRASS_TILE_PADDING,
      tile.y * GROUND_TILE_SIZE - GRASS_TILE_PADDING)
  }
  return canvas
}

/** Keep the repeat anchored to world coordinates, including negative coordinates.
 * Sprite backing dimensions are screen-sized, never the full world extent. */
export function editorGroundRepeatWindow(view: GroundViewport) {
  if (![view.centerX, view.centerY, view.width, view.height, view.zoom, view.rotation].every(Number.isFinite) ||
    view.width <= 0 || view.height <= 0 || view.zoom <= 0) return undefined
  const bounds = groundViewportBounds(view)
  const x = Math.floor(bounds.left / GROUND_REPEAT_SIZE) * GROUND_REPEAT_SIZE
  const y = Math.floor(bounds.top / GROUND_REPEAT_SIZE) * GROUND_REPEAT_SIZE
  return { x, y, width: Math.ceil((bounds.right - bounds.left + GROUND_REPEAT_SIZE) * view.zoom),
    height: Math.ceil((bounds.bottom - bounds.top + GROUND_REPEAT_SIZE) * view.zoom), zoom: view.zoom }
}

let nextOverview = 0

/** Editor-only repeat pass. At most two objects cover the entire overview.
 * The shared race renderer keeps its existing sprite budget and fallback. */
export class EditorGroundOverview {
  private readonly textureKey = `editor-ground-repeat-${++nextOverview}`
  private material: string | undefined
  private overlay: Phaser.GameObjects.TileSprite | undefined
  private base: Phaser.GameObjects.TileSprite | undefined
  private previous: string | undefined

  constructor(private readonly scene: Phaser.Scene) {}

  render(view: GroundViewport, environment: TrackEnvironmentId, night: boolean,
    base?: { readonly key: string; readonly width: number }): void {
    const window = editorGroundRepeatWindow(view)
    if (!window) { this.hide(); return }
    const material = `${environment}:${night}:${base?.key ?? 'standard'}`
    if (material !== this.material) {
      this.destroy()
      const canvas = bakeGroundRepeat(environment, night, Boolean(base))
      if (!this.scene.textures.addCanvas(this.textureKey, canvas)) throw new Error('Could not register editor ground repeat')
      this.overlay = this.scene.add.tileSprite(0, 0, 1, 1, this.textureKey)
        .setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground)
      if (base) {
        this.base = this.scene.add.tileSprite(0, 0, 1, 1, base.key)
          .setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground - 1)
      }
      this.material = material
    }
    const { x, y, width, height, zoom } = window
    const signature = `${x}:${y}:${width}:${height}:${zoom}`
    if (signature === this.previous) return
    const update = (sprite: Phaser.GameObjects.TileSprite | undefined, texelsPerWorldUnit: number) => {
      sprite?.setPosition(x, y).setSize(width, height).setScale(1 / zoom)
        .setTileScale(zoom / texelsPerWorldUnit).setVisible(true)
    }
    update(this.overlay, 1)
    if (base) update(this.base, base.width / GROUND_TILE_SIZE)
    this.previous = signature
  }

  hide(): void {
    if (this.previous === undefined) return
    this.overlay?.setVisible(false)
    this.base?.setVisible(false)
    this.previous = undefined
  }

  destroy(): void {
    this.overlay?.destroy()
    this.base?.destroy()
    this.overlay = undefined
    this.base = undefined
    if (this.scene.textures.exists(this.textureKey)) this.scene.textures.remove(this.textureKey)
    this.material = undefined
    this.previous = undefined
  }
}
