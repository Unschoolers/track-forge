import type Phaser from 'phaser'
import { TOPPER_COLORS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import type { Vector2 } from '@/domain/model'
import { ANTENNA, TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_URL, topperAtlasFrame } from '@/presentation/topperAtlas'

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

  draw(graphics: Phaser.GameObjects.Graphics, pose: Vector2 & { readonly angle: number }, scale: Vector2,
    cameraRotation: number, identity: PlayerIdentity): void {
    const sin = Math.sin(pose.angle)
    const cos = Math.cos(pose.angle)
    const x = pose.x + ANTENNA.mountX * scale.x * cos
    const y = pose.y + ANTENNA.mountX * scale.x * sin
    const baseX = x - ANTENNA.mountY * scale.y * sin
    const baseY = y + ANTENNA.mountY * scale.y * cos
    const cx = x - ANTENNA.tipY * scale.y * sin
    const cy = y + ANTENNA.tipY * scale.y * cos
    const size = ANTENNA.size * scale.y
    graphics.lineStyle(2 * scale.y, 0x101821, 1)
    graphics.lineBetween(baseX, baseY, cx, cy)
    graphics.lineStyle(0.8 * scale.y, 0xd5dfeb, 1)
    graphics.lineBetween(baseX, baseY, cx, cy)
    graphics.fillStyle(0x101821, 1)
    graphics.fillCircle(baseX, baseY, 1.8 * scale.y)

    if (!this.scene.textures.exists(TEXTURE_KEY)) {
      graphics.fillStyle(TOPPER_COLORS[identity.color], 1)
      graphics.fillCircle(cx, cy, size * 0.38)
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
