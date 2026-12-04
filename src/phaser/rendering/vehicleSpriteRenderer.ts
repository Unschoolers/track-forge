import { getCarPaint, type PaintGarage, type PaintChoice } from '@/domain/progression/carPaint'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type Phaser from 'phaser'
import type { RaceSun } from './raceSun'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, vehicleBitmapBounds, type SeasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'

export interface VehicleBodyPainter {
  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
  drawPaint?(car: CarId, paint: PaintChoice, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
  drawPlayer?(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
}

const skinTextureKey = (skin: SeasonalVehicleBitmap): string => 'trackforge-vehicle-' + skin.id.replace(':', '-')
const textureKey = (car: CarId): string => `trackforge-vehicle-${car}`
const paintTextureKey = (car: CarId, paint: PaintChoice): string => `trackforge-player-paint-${car}-${paint}`

/** Four shared textures, with a scene-owned pool reused across all race frames. */
export class VehicleSpriteRenderer implements VehicleBodyPainter {
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private readonly available = new Set<CarId>()
  private readonly bounds = new Map(CAR_IDS.map(car => [car, vehicleBitmapBounds(car)]))
  private used = 0
  private readonly playerPaintKeys = new Map<CarId, string>()
  private readonly paintKeys = new Set<string>()

  constructor(private readonly scene: Phaser.Scene, resolve = getVehicleBitmap, garage?: PaintGarage, nearbyPaints: readonly { car: CarId; paint: PaintChoice }[] = [], private readonly skin?: SeasonalVehicleBitmap, private readonly sun?: RaceSun) {
    for (const car of CAR_IDS) {
      const bitmap = resolve(car)
      if (!bitmap) continue
      const key = textureKey(car)
      if (!scene.textures.exists(key) && !scene.textures.addImage(key, bitmap)) {
        throw new Error(`Could not register vehicle artwork for ${car}`)
      }
      this.sun?.texture(key, car)
      this.available.add(car)
      if (skin?.car === car) {
        const key = skinTextureKey(skin)
        if (!scene.textures.exists(key) && !scene.textures.addImage(key, skin.bitmap)) throw new Error('Could not register seasonal vehicle artwork: ' + skin.id)
        this.sun?.texture(key, 'vintage')
      }
      const equipped = getCarPaint(garage, car).equipped
      const paints = new Set([equipped, ...nearbyPaints.filter(choice => choice.car === car).map(choice => choice.paint)])
      for (const paint of paints) {
        if (paint === 'factory') continue
        const paintedKey = paintTextureKey(car, paint)
        if (!scene.textures.exists(paintedKey)) {
          if (!scene.textures.addCanvas(paintedKey, createPaintedVehicleBitmap(bitmap, car, paint))) {
            throw new Error(`Could not register vehicle paint for ${car}`)
          }
          this.paintKeys.add(paintedKey)
        }
        this.sun?.texture(paintedKey, car)
        if (paint === equipped) this.playerPaintKeys.set(car, paintedKey)
      }
    }
  }

  beginFrame(): void { this.used = 0 }

  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, textureKey(car))
  }

  drawPaint(car: CarId, paint: PaintChoice, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    const key = paint === 'factory' ? textureKey(car) : paintTextureKey(car, paint)
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, key)
  }

  drawPlayer(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, this.skin?.car === car ? skinTextureKey(this.skin) : this.playerPaintKeys.get(car) ?? textureKey(car))
  }

  private drawBody(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, key: string): boolean {
    if (!this.available.has(car)) return false
    if (!this.scene.textures.exists(key)) throw new Error(`Missing staged vehicle texture for ${car}`)
    const bounds = this.skin && key === skinTextureKey(this.skin) ? this.skin.bounds : this.bounds.get(car)
    if (!bounds) throw new Error(`Missing vehicle bounds for ${car}`)
    const renderedKey = this.sun?.texture(key, this.skin && key === skinTextureKey(this.skin) ? 'vintage' : car) ?? key
    let sprite = this.sprites[this.used]
    if (!sprite) {
      sprite = this.scene.add.image(x, y, renderedKey)
      this.sun?.apply(sprite)
      this.sprites.push(sprite)
    }
    // Keep all bodies below their overlay graphics but above the same bridge
    // layer's shadows. Monotonic depth retains the established player-last order.
    const spriteDepth = depth - 0.1 / (this.used + 1)
    this.used++
    if (sprite.depth !== spriteDepth) sprite.setDepth(spriteDepth)
    if (sprite.texture.key !== renderedKey) sprite.setTexture(renderedKey)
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
    for (const key of this.paintKeys) this.scene.textures.remove(key)
    this.paintKeys.clear()
    this.playerPaintKeys.clear()
    this.used = 0
  }
}
