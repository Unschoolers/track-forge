import type Phaser from 'phaser'
import {
  drawMetallicReflection, METALLIC_ANGLE_STEP, METALLIC_DIRECTIONS, metallicReflectionFrame,
} from '@/presentation/metallicVehicleFinish'
import { createVehiclePaintContext } from '@/presentation/vehiclePaintArt'

const FRAME_WIDTH = 192
const COLUMNS = 6
const PADDING = 1

export interface MetallicReflectionLight {
  readonly angle: number
  readonly strength: number
  readonly night: boolean
  readonly dynamic: boolean
}

/** One small atlas per staged metallic body and one pooled sprite per visible
 * metallic car. Switching direction updates UVs on the existing image. */
export class VehicleMetallicReflections {
  private readonly textures = new Map<string, string>()
  private readonly images: Phaser.GameObjects.Image[] = []
  private used = 0

  constructor(private readonly scene: Phaser.Scene, private readonly light: MetallicReflectionLight) {}

  stage(paintKey: string, mask: HTMLCanvasElement): void {
    const key = paintKey + '-reflection'
    const height = Math.max(1, Math.round(mask.height * FRAME_WIDTH / mask.width))
    const strideX = FRAME_WIDTH + PADDING * 2
    const strideY = height + PADDING * 2
    const atlas = createVehiclePaintContext(COLUMNS * strideX, METALLIC_DIRECTIONS / COLUMNS * strideY)
    const reducedMask = createVehiclePaintContext(FRAME_WIDTH, height)
    reducedMask.drawImage(mask, 0, 0, FRAME_WIDTH, height)
    const frame = createVehiclePaintContext(FRAME_WIDTH, height)
    for (let i = 0; i < METALLIC_DIRECTIONS; i++) {
      drawMetallicReflection(frame, reducedMask.canvas, i * METALLIC_ANGLE_STEP, this.light.night)
      atlas.drawImage(frame.canvas, (i % COLUMNS) * strideX + PADDING, Math.floor(i / COLUMNS) * strideY + PADDING)
    }
    const texture = this.scene.textures.addCanvas(key, atlas.canvas)
    if (!texture) throw new Error('Could not register metallic paint atlas: ' + paintKey)
    this.textures.set(paintKey, key)
    for (let i = 0; i < METALLIC_DIRECTIONS; i++) {
      const x = (i % COLUMNS) * strideX + PADDING
      const y = Math.floor(i / COLUMNS) * strideY + PADDING
      if (!texture.add(String(i), 0, x, y, FRAME_WIDTH, height)) {
        throw new Error('Could not register metallic paint frame: ' + key + '/' + i)
      }
    }
  }

  beginFrame(): void {
    this.used = 0
  }

  draw(paintKey: string, body: Phaser.GameObjects.Image, depth: number): void {
    const key = this.textures.get(paintKey)
    if (!key) return
    const frame = String(metallicReflectionFrame(body.rotation, this.light.angle))
    let image = this.images[this.used++]
    if (!image) {
      image = this.scene.add.image(body.x, body.y, key, frame).setAlpha(this.light.strength)
      this.images.push(image)
    }
    if (image.texture.key !== key) image.setTexture(key, frame)
    else if (image.frame.name !== frame) image.setFrame(frame)
    if (image.depth !== depth) image.setDepth(depth)
    image.setOrigin(body.originX, body.originY)
      .setPosition(body.x, body.y).setRotation(body.rotation)
      .setDisplaySize(body.displayWidth, body.displayHeight).setVisible(true)
  }

  endFrame(): void {
    for (let i = this.used; i < this.images.length; i++) this.images[i]?.setVisible(false)
  }

  destroy(): void {
    for (const image of this.images.splice(0)) image.destroy()
    for (const key of this.textures.values()) this.scene.textures.remove(key)
    this.textures.clear()
  }
}
