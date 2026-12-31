import type Phaser from 'phaser'

/** One scene owns the images. The texture manager retains the small masks across races. */
export class VehicleEffectSprites {
  private readonly images: Phaser.GameObjects.Image[] = []
  private readonly reserved: Phaser.GameObjects.Image[] = []
  private used = 0

  constructor(private readonly scene: Phaser.Scene, private readonly blend?: number) {}

  /** Construct outside the render loop without changing display-list order. */
  protected reserve(count: number, key: string): void {
    for (let i = this.images.length + this.reserved.length; i < count; i++) {
      const config = { key, add: false }
      this.reserved.push(this.scene.make.image(config))
    }
  }

  private addImage(key: string): Phaser.GameObjects.Image {
    const reserved = this.reserved.pop()
    const image = reserved ?? this.scene.add.image(0, 0, key)
    if (reserved) this.scene.add.existing(reserved)
    if (this.blend !== undefined) image.setBlendMode(this.blend)
    return image
  }

  take(key: string, depth: number): Phaser.GameObjects.Image {
    let image = this.images[this.used]
    if (!image) {
      image = this.addImage(key)
      this.images.push(image)
    }
    this.used++
    if (image.depth !== depth) image.setDepth(depth)
    if (image.texture.key !== key) image.setTexture(key)
    if (!image.visible) image.setVisible(true)
    return image
  }

  endFrame(): void {
    for (let i = this.used; i < this.images.length; i++) {
      const image = this.images[i]
      if (image?.visible) image.setVisible(false)
    }
    this.used = 0
  }

  destroy(): void {
    for (const image of this.images) image.destroy()
    for (const image of this.reserved) image.destroy()
    this.images.length = 0
    this.reserved.length = 0
    this.used = 0
  }
}
