import type Phaser from 'phaser'
import { TOPPER_COLORS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_URL, topperAtlasFrame } from '@/presentation/topperAtlas'

const TEXTURE_KEY = 'trackforge-topper-atlas'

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

  constructor(private readonly scene: Phaser.Scene) {}

  beginFrame(): void {
    this.used = 0
  }

  draw(graphics: Phaser.GameObjects.Graphics, pose: { readonly x: number; readonly y: number }, scale: number,
    cameraRotation: number, identity: PlayerIdentity): void {
    const { x, y } = pose
    const sin = Math.sin(cameraRotation)
    const cos = Math.cos(cameraRotation)
    const distance = 23 * scale
    const cx = x - sin * distance
    const cy = y - cos * distance
    const rightX = cos * 3 * scale
    const rightY = -sin * 3 * scale
    const tipX = x - sin * 11 * scale
    const tipY = y - cos * 11 * scale
    const baseX = x - sin * 17 * scale
    const baseY = y - cos * 17 * scale
    graphics.fillStyle(0x14202b, 0.95)
    graphics.fillTriangle(baseX - rightX * 1.5, baseY - rightY * 1.5,
      baseX + rightX * 1.5, baseY + rightY * 1.5, tipX, tipY)
    graphics.fillStyle(TOPPER_COLORS[identity.color], 0.85)
    graphics.fillTriangle(baseX - rightX, baseY - rightY, baseX + rightX, baseY + rightY, tipX, tipY)

    if (!this.scene.textures.exists(TEXTURE_KEY)) {
      // Canvas-only or failed asset loads still retain a readable identity marker.
      graphics.fillStyle(TOPPER_COLORS[identity.color], 1)
      graphics.fillTriangle(cx - cos * 5 * scale, cy + sin * 5 * scale,
        cx + cos * 5 * scale, cy - sin * 5 * scale, cx - sin * 6 * scale, cy - cos * 6 * scale)
      graphics.fillTriangle(cx - cos * 5 * scale, cy + sin * 5 * scale,
        cx + cos * 5 * scale, cy - sin * 5 * scale, cx + sin * 6 * scale, cy + cos * 6 * scale)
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
    sprite.setPosition(cx, cy).setRotation(-cameraRotation).setDisplaySize(23 * scale, 23 * scale).setVisible(true)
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
