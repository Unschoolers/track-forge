import type Phaser from 'phaser'
import { TOPPER_COLORS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_URL, topperAtlasFrame } from '@/presentation/topperAtlas'

const TEXTURE_KEY = 'trackforge-topper-atlas'
// The atlas has transparent margins around each emblem.
const MIN_EMBLEM_SIZE = 34
const MAX_EMBLEM_SIZE = 40
const CAR_EMBLEM_RATIO = 30

/** Load once through Phaser's shared texture manager. */
export function preloadTopperAtlas(scene: Phaser.Scene): void {
  if (!scene.textures.exists(TEXTURE_KEY)) {
    scene.load.spritesheet(TEXTURE_KEY, TOPPER_ATLAS_URL, {
      frameWidth: TOPPER_ATLAS_CELL_SIZE,
      frameHeight: TOPPER_ATLAS_CELL_SIZE,
    })
  }
}

/** Scene-owned, pooled emblems. Rotation follows the camera's screen axes. */
export class TopperSpriteRenderer {
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private used = 0
  private logicalZoom = 1

  constructor(private readonly scene: Phaser.Scene) {}

  beginFrame(logicalZoom = 1): void {
    this.used = 0
    this.logicalZoom = Number.isFinite(logicalZoom) && logicalZoom > 0 ? logicalZoom : 1
  }

  draw(graphics: Phaser.GameObjects.Graphics, pose: { readonly x: number; readonly y: number }, scale: number,
    cameraRotation: number, identity: PlayerIdentity): void {
    const { x, y } = pose
    const sin = Math.sin(cameraRotation)
    const cos = Math.cos(cameraRotation)
    const size = Math.max(MIN_EMBLEM_SIZE, Math.min(MAX_EMBLEM_SIZE, CAR_EMBLEM_RATIO * scale * this.logicalZoom)) / this.logicalZoom
    const unit = 1 / this.logicalZoom
    const tipDistance = 11 * scale
    const baseDistance = tipDistance + 5 * unit
    const distance = baseDistance + size / 2 - unit
    const cx = x - sin * distance
    const cy = y - cos * distance
    const rightX = cos * 3 * unit
    const rightY = -sin * 3 * unit
    const tipX = x - sin * tipDistance
    const tipY = y - cos * tipDistance
    const baseX = x - sin * baseDistance
    const baseY = y - cos * baseDistance
    graphics.fillStyle(0x14202b, 0.95)
    graphics.fillTriangle(baseX - rightX * 1.5, baseY - rightY * 1.5,
      baseX + rightX * 1.5, baseY + rightY * 1.5, tipX, tipY)
    graphics.fillStyle(TOPPER_COLORS[identity.color], 0.85)
    graphics.fillTriangle(baseX - rightX, baseY - rightY, baseX + rightX, baseY + rightY, tipX, tipY)

    if (!this.scene.textures.exists(TEXTURE_KEY)) {
      // Canvas-only or failed asset loads still retain a readable identity marker.
      graphics.fillStyle(TOPPER_COLORS[identity.color], 1)
      graphics.fillTriangle(cx - cos * size * 0.2, cy + sin * size * 0.2,
        cx + cos * size * 0.2, cy - sin * size * 0.2, cx - sin * size * 0.24, cy - cos * size * 0.24)
      graphics.fillTriangle(cx - cos * size * 0.2, cy + sin * size * 0.2,
        cx + cos * size * 0.2, cy - sin * size * 0.2, cx + sin * size * 0.24, cy + cos * size * 0.24)
      return
    }

    const frame = topperAtlasFrame(identity)
    let sprite = this.sprites[this.used]
    if (!sprite) {
      sprite = this.scene.add.image(cx, cy, TEXTURE_KEY, frame)
      this.sprites.push(sprite)
    }
    this.used++
    if (Number(sprite.frame.name) !== frame) sprite.setFrame(frame)
    if (sprite.depth !== graphics.depth + 0.1) sprite.setDepth(graphics.depth + 0.1)
    sprite.setPosition(cx, cy).setRotation(-cameraRotation).setDisplaySize(size, size).setVisible(true)
  }

  endFrame(): void {
    for (let index = this.used; index < this.sprites.length; index++) this.sprites[index]?.setVisible(false)
  }

  destroy(): void {
    for (const sprite of this.sprites) sprite.destroy()
    this.sprites.length = 0
    this.used = 0
  }
}
