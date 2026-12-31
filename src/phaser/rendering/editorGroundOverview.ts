import { groundFrame } from '@/presentation/environments/daylightArt'
import type Phaser from 'phaser'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS, groundViewportBounds, visibleGroundTiles, type GroundViewport } from '@/presentation/environments/groundTexture'
import { WORLD_RENDER_DEPTH } from './renderLayers'

export const GROUND_REPEAT_SIZE = GROUND_TILE_SIZE * GROUND_TILE_VARIANTS
const MACRO_PIXELS = 1024
const MIN_SCREEN_TILE = 256

export interface GroundRepeatSource {
  readonly canvas: HTMLCanvasElement
  readonly worldSize: number
}

function createCanvas(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for editor ground')
  return { canvas, context }
}

/** The daytime light field and night patch hash both repeat within eight tiles.
 * Include neighboring padded tiles so the repeating pattern has no cut marks.
 * The HD base is filtered into the same pass: overview texels already cover
 * multiple source texels, so a second full-screen sampling pass is unnecessary. */
export function bakeGroundRepeat(environment: TrackEnvironmentId, night: boolean, base?: HTMLCanvasElement): HTMLCanvasElement {
  const { canvas, context } = createCanvas(GROUND_REPEAT_SIZE)
  if (base) {
    const filtered = createCanvas(GROUND_TILE_SIZE)
    filtered.context.drawImage(base, 0, 0, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
    const pattern = context.createPattern(filtered.canvas, 'repeat')
    if (!pattern) throw new Error('Could not create editor ground base pattern')
    context.fillStyle = pattern
    context.fillRect(0, 0, GROUND_REPEAT_SIZE, GROUND_REPEAT_SIZE)
  }
  const tiles = visibleGroundTiles({
    left: -GROUND_TILE_SIZE, top: -GROUND_TILE_SIZE,
    right: GROUND_REPEAT_SIZE, bottom: GROUND_REPEAT_SIZE,
  }, (GROUND_TILE_VARIANTS + 2) ** 2)
  for (const tile of tiles) {
    context.drawImage(getEnvironmentTileImage(environment, groundFrame(tile, night), night, Boolean(base)),
      tile.x * GROUND_TILE_SIZE - GRASS_TILE_PADDING,
      tile.y * GROUND_TILE_SIZE - GRASS_TILE_PADDING)
  }
  return canvas
}

/** Screen-sized, power-of-two groups of the exact world-aligned repeat.
 * Only cross a band when the repeat would otherwise become too small on screen. */
export function editorGroundRepeatWindow(view: GroundViewport, repeatSize = GROUND_REPEAT_SIZE) {
  if (![view.centerX, view.centerY, view.width, view.height, view.zoom, view.rotation].every(Number.isFinite) ||
    view.width <= 0 || view.height <= 0 || view.zoom <= 0) return undefined
  const factor = Math.max(1, 2 ** Math.ceil(Math.log2(MIN_SCREEN_TILE / (repeatSize * view.zoom))))
  const size = repeatSize * factor
  const bounds = groundViewportBounds(view)
  const left = Math.floor(bounds.left / size)
  const top = Math.floor(bounds.top / size)
  const right = Math.floor(bounds.right / size)
  const bottom = Math.floor(bounds.bottom / size)
  if (![left, top, right, bottom, size].every(Number.isSafeInteger)) return undefined
  return { left, top, right, bottom, size, factor }
}

function bakeMacro(repeat: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  if (factor === 1) return repeat
  // Prefilter the repeat before tiling; never issue thousands of tiny draw
  // calls for a far-out view. Below one texel per repeat its mean is sufficient.
  const pixels = Math.max(1, MACRO_PIXELS / factor)
  const filtered = createCanvas(pixels)
  filtered.context.imageSmoothingQuality = 'high'
  filtered.context.drawImage(repeat, 0, 0, pixels, pixels)
  const { canvas, context } = createCanvas(MACRO_PIXELS)
  const pattern = context.createPattern(filtered.canvas, 'repeat')
  if (!pattern) throw new Error('Could not create editor ground macro pattern')
  context.fillStyle = pattern
  context.fillRect(0, 0, MACRO_PIXELS, MACRO_PIXELS)
  return canvas
}

let nextOverview = 0

/** World-aligned repeat pass using ordinary batched images, not a full-screen
 * TileSprite shader. Texture preparation happens only on material/band changes;
 * moving within a band only repositions a viewport-bounded sprite pool. */
export class EditorGroundOverview {
  private readonly textureKey = `editor-ground-repeat-${++nextOverview}`
  private material: string | undefined
  private repeat: HTMLCanvasElement | undefined
  private factor: number | undefined
  private readonly images: Phaser.GameObjects.Image[] = []
  private previous: string | undefined

  constructor(private readonly scene: Phaser.Scene) {}

  render(view: GroundViewport, environment: TrackEnvironmentId, night: boolean, base?: HTMLCanvasElement, replacement?: GroundRepeatSource): void {
    const window = editorGroundRepeatWindow(view, replacement?.worldSize)
    if (!window) { this.hide(); return }
    const material = replacement ? `replacement:${night}:${replacement.worldSize}` : `${environment}:${night}:${Boolean(base)}`
    this.prepareTexture(material, window.factor, environment, night, { base, replacement: replacement?.canvas })
    const { left, top, right, bottom, size } = window
    const signature = `${left}:${top}:${right}:${bottom}:${size}`
    if (signature === this.previous) return
    let index = 0
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        let image = this.images[index++]
        if (!image) {
          image = this.scene.add.image(0, 0, this.textureKey).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.ground)
          this.images.push(image)
        }
        image.setPosition(x * size, y * size).setDisplaySize(size, size).setVisible(true)
      }
    }
    for (let i = index; i < this.images.length; i++) this.images[i]?.setVisible(false)
    this.previous = signature
  }

  private prepareTexture(material: string, factor: number, environment: TrackEnvironmentId, night: boolean, { base, replacement }: { base: HTMLCanvasElement | undefined; replacement: HTMLCanvasElement | undefined }): void {
    if (material !== this.material) {
      this.destroy()
      this.repeat = replacement ?? bakeGroundRepeat(environment, night, base)
      this.material = material
    }
    if (this.factor !== factor) {
      this.releaseImages()
      if (!this.repeat) throw new Error('Missing editor ground repeat')
      const canvas = bakeMacro(this.repeat, factor)
      if (!this.scene.textures.addCanvas(this.textureKey, canvas)) throw new Error('Could not register editor ground repeat')
      this.factor = factor
    }
  }

  hide(): void {
    if (this.previous === undefined) return
    for (const image of this.images) image.setVisible(false)
    this.previous = undefined
  }

  private releaseImages(): void {
    for (const image of this.images) image.destroy()
    this.images.length = 0
    if (this.scene.textures.exists(this.textureKey)) this.scene.textures.remove(this.textureKey)
    this.factor = undefined
    this.previous = undefined
  }

  destroy(): void {
    this.releaseImages()
    this.repeat = undefined
    this.material = undefined
  }
}
