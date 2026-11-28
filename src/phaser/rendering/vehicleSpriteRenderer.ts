import { getCarPaint, type PaintGarage } from '@/domain/progression/carPaint'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type Phaser from 'phaser'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'

export interface VehicleBodyPainter {
  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
  drawPlayer?(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
}

const textureKey = (car: CarId): string => `trackforge-vehicle-${car}`

/** Four shared textures, with a scene-owned pool reused across all race frames. */
export class VehicleSpriteRenderer implements VehicleBodyPainter {
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private readonly available = new Set<CarId>()
  private readonly bounds = new Map(CAR_IDS.map(car => [car, vehicleBitmapBounds(car)]))
  private used = 0
  private readonly playerPaintKeys = new Map<CarId, string>()

  constructor(private readonly scene: Phaser.Scene, resolve = getVehicleBitmap, garage?: PaintGarage) {
    for (const car of CAR_IDS) {
      const bitmap = resolve(car)
      if (!bitmap) continue
      const key = textureKey(car)
      if (!scene.textures.exists(key) && !scene.textures.addImage(key, bitmap)) {
        throw new Error(`Could not register vehicle artwork for ${car}`)
      }
      this.available.add(car)
      const paint = getCarPaint(garage, car).equipped
      if (paint !== 'factory') {
        const paintedKey = `trackforge-player-paint-${car}-${paint}`
        if (!scene.textures.exists(paintedKey) && !scene.textures.addCanvas(paintedKey, createPaintedVehicleBitmap(bitmap, car, paint))) {
          throw new Error(`Could not register player paint for ${car}`)
        }
        this.playerPaintKeys.set(car, paintedKey)
      }
    }
  }

  beginFrame(): void { this.used = 0 }

  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, textureKey(car))
  }

  drawPlayer(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, this.playerPaintKeys.get(car) ?? textureKey(car))
  }

  private drawBody(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, key: string): boolean {
    if (!this.available.has(car)) return false
    const bounds = this.bounds.get(car)
    if (!bounds) throw new Error(`Missing vehicle bounds for ${car}`)
    let sprite = this.sprites[this.used]
    if (!sprite) {
      sprite = this.scene.add.image(x, y, key)
      this.sprites.push(sprite)
    }
    // Keep all bodies below their overlay graphics but above the same bridge
    // layer's shadows. Monotonic depth retains the established player-last order.
    const spriteDepth = depth - 0.1 / (this.used + 1)
    this.used++
    if (sprite.depth !== spriteDepth) sprite.setDepth(spriteDepth)
    if (sprite.texture.key !== key) sprite.setTexture(key)
    sprite.setOrigin(-bounds.x / bounds.width, 0.5)
      .setPosition(x, y).setRotation(angle)
      .setDisplaySize(bounds.width * scaleX, bounds.height * scaleY)
      .setVisible(true)
    return true
  }

  endFrame(): void {
    for (let index = this.used; index < this.sprites.length; index++) this.sprites[index]?.setVisible(false)
  }

  destroy(): void {
    for (const sprite of this.sprites.splice(0)) sprite.destroy()
    for (const key of this.playerPaintKeys.values()) this.scene.textures.remove(key)
    this.playerPaintKeys.clear()
    this.used = 0
  }
}
