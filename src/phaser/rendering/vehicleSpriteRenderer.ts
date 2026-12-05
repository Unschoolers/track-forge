import { getCarPaint, type PaintGarage, type PaintChoice } from '@/domain/progression/carPaint'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type Phaser from 'phaser'
import type { RaceSun } from './raceSun'
import type { PaintRarityEffects } from './paintRarityEffects'
import { VehicleMetallicReflections, type MetallicReflectionLight } from './vehicleMetallicReflections'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, vehicleBitmapBounds, type SeasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'

export interface VehicleBodyPainter {
  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
  drawPaint?(car: CarId, paint: PaintChoice, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
  drawPlayer?(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, moving?: boolean): boolean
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
  private readonly playerPaints = new Map<CarId, PaintChoice>()
  private readonly paintKeys = new Set<string>()
  private readonly metallic: VehicleMetallicReflections | undefined

  constructor(private readonly scene: Phaser.Scene, resolve = getVehicleBitmap, garage?: PaintGarage, nearbyPaints: readonly { car: CarId; paint: PaintChoice }[] = [], private readonly skin?: SeasonalVehicleBitmap, private readonly sun?: RaceSun, private readonly rarityEffects?: PaintRarityEffects, reflectionLight?: MetallicReflectionLight) {
    const metallic = reflectionLight?.dynamic ? new VehicleMetallicReflections(scene, reflectionLight) : undefined
    this.metallic = metallic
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
      this.playerPaints.set(car, equipped)
      const paints = new Set([equipped, ...nearbyPaints.filter(choice => choice.car === car).map(choice => choice.paint)])
      for (const paint of paints) {
        if (paint === 'factory') continue
        const paintedKey = paintTextureKey(car, paint)
        if (!scene.textures.exists(paintedKey)) {
          const artwork = createPaintedVehicleBitmap(bitmap, car, paint, reflectionLight?.night,
            metallic ? mask => metallic.stage(paintedKey, mask) : undefined)
          if (!scene.textures.addCanvas(paintedKey, artwork)) {
            throw new Error(`Could not register vehicle paint for ${car}`)
          }
          this.paintKeys.add(paintedKey)
        }
        this.sun?.texture(paintedKey, car)
        if (paint === equipped) this.playerPaintKeys.set(car, paintedKey)
      }
    }
  }

  beginFrame(deltaSeconds = 0, running = false): void {
    this.used = 0
    this.metallic?.beginFrame()
    this.rarityEffects?.beginFrame(deltaSeconds, running)
  }

  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, textureKey(car))
  }

  drawPaint(car: CarId, paint: PaintChoice, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean {
    const key = paint === 'factory' ? textureKey(car) : paintTextureKey(car, paint)
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, key, paint, true)
  }

  drawPlayer(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, moving = true): boolean {
    const skin = this.skin?.car === car ? this.skin : undefined
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, skin ? skinTextureKey(skin) : this.playerPaintKeys.get(car) ?? textureKey(car), skin ? 'factory' : this.playerPaints.get(car) ?? 'factory', moving)
  }

  private drawBody(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, key: string, paint: PaintChoice = 'factory', moving = false): boolean {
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
    // Place each reflection immediately above its own body and below the next body.
    this.metallic?.draw(key, sprite, depth - 0.1 / (this.used + 0.5))
    this.rarityEffects?.draw(car, paint, { x: x + Math.cos(angle) * (bounds.x + bounds.width / 2) * scaleX, y: y + Math.sin(angle) * (bounds.x + bounds.width / 2) * scaleX, angle, width: bounds.width * scaleX, height: bounds.height * scaleY, rear: -bounds.width * scaleX / 2, depth }, moving)
    return true
  }

  endFrame(): void {
    this.metallic?.endFrame()
    this.rarityEffects?.endFrame()
    for (let index = this.used; index < this.sprites.length; index++) this.sprites[index]?.setVisible(false)
  }

  destroy(): void {
    for (const sprite of this.sprites.splice(0)) sprite.destroy()
    for (const key of this.paintKeys) this.scene.textures.remove(key)
    this.paintKeys.clear()
    this.playerPaintKeys.clear()
    this.playerPaints.clear()
    this.metallic?.destroy()
    this.rarityEffects?.destroy()
    this.used = 0
  }
}
