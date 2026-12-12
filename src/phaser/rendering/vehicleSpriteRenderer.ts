import { getCarPaint, type PaintGarage, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type Phaser from 'phaser'
import type { GhostPose } from '@/application/race/ghostReplay'
import type { RaceSun } from './raceSun'
import type { PaintEffectPose, PaintRarityEffects } from './paintRarityEffects'
import { VehicleMetallicReflections, type MetallicReflectionLight } from './vehicleMetallicReflections'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, vehicleBitmapBounds, type SeasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'
import { seasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'
import { VINTAGE_SKIN_ID, type VehicleSkinId } from '@/domain/progression/vehicleSkins'

export const REPLAY_GHOST_ALPHA = .65

export interface VehicleBodyPainter {
  drawGhost?(pose: GhostPose, scale: number, depth: number): boolean
  draw(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number): boolean
  drawPaint?(car: CarId, paint: PaintChoice, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, skin?: VehicleSkinId, neonColor?: PaintColor): boolean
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
  private readonly skins = new Map<VehicleSkinId, SeasonalVehicleBitmap>()
  private readonly skinByTexture = new Map<string, SeasonalVehicleBitmap>()
  private readonly metallic: VehicleMetallicReflections | undefined

  constructor(private readonly scene: Phaser.Scene, resolve = getVehicleBitmap, garage?: PaintGarage, nearbyPaints: readonly { car: CarId; paint: PaintChoice; local?: boolean }[] = [], private readonly skin?: SeasonalVehicleBitmap, private readonly sun?: RaceSun, private readonly rarityEffects?: PaintRarityEffects, reflectionLight?: MetallicReflectionLight, private readonly neonColor?: PaintColor, nearbySkins: readonly { car: CarId; skin: VehicleSkinId }[] = []) {
    this.metallic = reflectionLight?.dynamic ? new VehicleMetallicReflections(scene, reflectionLight) : undefined
    try {
      if (skin) this.skins.set(skin.id, skin)
      for (const item of nearbySkins) {
        const bitmap = seasonalVehicleBitmap(item.skin)
        if (bitmap) this.skins.set(item.skin, bitmap)
      }
      for (const vehicleSkin of this.skins.values()) this.skinByTexture.set(skinTextureKey(vehicleSkin), vehicleSkin)
      this.stageVehicles(resolve, garage, nearbyPaints, reflectionLight?.night ?? false)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  private stageVehicles(resolve: typeof getVehicleBitmap, garage: PaintGarage | undefined,
    nearbyPaints: readonly { car: CarId; paint: PaintChoice; local?: boolean }[], night: boolean): void {
    const { scene } = this
    for (const car of CAR_IDS) {
      const bitmap = resolve(car)
      if (!bitmap) continue
      const key = textureKey(car)
      if (!scene.textures.exists(key) && !scene.textures.addImage(key, bitmap)) {
        throw new Error(`Could not register vehicle artwork for ${car}`)
      }
      this.sun?.texture(key, car)
      this.available.add(car)
      this.stageSkins(car)
      this.stagePaints(car, bitmap, garage, nearbyPaints, night)
    }
  }

  private stageSkins(car: CarId): void {
    const { scene } = this
    for (const vehicleSkin of this.skins.values()) {
      if (vehicleSkin.car !== car) continue
      const key = skinTextureKey(vehicleSkin)
      if (!scene.textures.exists(key) && !scene.textures.addImage(key, vehicleSkin.bitmap)) throw new Error('Could not register seasonal vehicle artwork: ' + vehicleSkin.id)
      this.sun?.texture(key, 'vintage')
    }
  }

  private stagePaints(car: CarId, bitmap: NonNullable<ReturnType<typeof getVehicleBitmap>>, garage: PaintGarage | undefined,
    nearbyPaints: readonly { car: CarId; paint: PaintChoice; local?: boolean }[], night: boolean): void {
    const { scene, metallic } = this
    const equipped = getCarPaint(garage, car).equipped
    const playerPaint = nearbyPaints.find(choice => choice.local && choice.car === car)?.paint ?? equipped
    this.playerPaints.set(car, playerPaint)
    const paints = new Set([equipped, ...nearbyPaints.filter(choice => choice.car === car).map(choice => choice.paint)])
    for (const paint of paints) {
      if (paint === 'factory') continue
      const paintedKey = paintTextureKey(car, paint)
      if (!scene.textures.exists(paintedKey)) {
        const artwork = createPaintedVehicleBitmap(bitmap, car, paint, night,
          metallic ? mask => metallic.stage(paintedKey, mask) : undefined)
        if (!scene.textures.addCanvas(paintedKey, artwork)) {
          throw new Error(`Could not register vehicle paint for ${car}`)
        }
        this.paintKeys.add(paintedKey)
      }
      this.sun?.texture(paintedKey, car)
      if (paint === playerPaint) this.playerPaintKeys.set(car, paintedKey)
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

  drawPaint(car: CarId, paint: PaintChoice, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, skinId?: VehicleSkinId, neonColor?: PaintColor): boolean {
    const key = paint === 'factory' ? textureKey(car) : paintTextureKey(car, paint)
    const skin = skinId ? this.skins.get(skinId) : undefined
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, skin?.car === car ? skinTextureKey(skin) : key, paint, true, neonColor)
  }

  drawPlayer(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, moving = true): boolean {
    const skin = this.skin?.car === car ? this.skin : undefined
    return this.drawBody(car, x, y, angle, scaleX, scaleY, depth, skin ? skinTextureKey(skin) : this.playerPaintKeys.get(car) ?? textureKey(car), skin ? 'factory' : this.playerPaints.get(car) ?? 'factory', moving, this.neonColor)
  }

  drawGhost(pose: GhostPose, scale: number, depth: number): boolean {
    const appearance = pose.appearance
    if (!appearance) return false
    const { paint, skin: skinId, neonColor } = appearance
    const skin = skinId ? this.skins.get(skinId) : undefined
    const key = skin?.car === pose.car ? skinTextureKey(skin) : paint === 'factory' ? textureKey(pose.car) : paintTextureKey(pose.car, paint)
    return this.drawBody(pose.car, pose.x, pose.y, pose.angle, scale, scale, depth, key, paint, false, neonColor, REPLAY_GHOST_ALPHA)
  }

  private drawBody(car: CarId, x: number, y: number, angle: number, scaleX: number, scaleY: number, depth: number, key: string, paint: PaintChoice = 'factory', moving = false, neonColor?: PaintColor, alpha = 1): boolean {
    if (!this.available.has(car)) return false
    if (!this.scene.textures.exists(key)) throw new Error(`Missing staged vehicle texture for ${car}`)
    const renderedSkin = this.skinByTexture.get(key)
    const bounds = renderedSkin?.bounds ?? this.bounds.get(car)
    if (!bounds) throw new Error(`Missing vehicle bounds for ${car}`)
    const renderedKey = this.sun?.texture(key, renderedSkin ? 'vintage' : car) ?? key
    const sprite = this.acquireSprite(x, y, renderedKey, depth, alpha)
    sprite.setOrigin(-bounds.x / bounds.width, 0.5)
      .setPosition(x, y).setRotation(angle)
      .setDisplaySize(bounds.width * scaleX, bounds.height * scaleY)
      .setAlpha(alpha).setVisible(true)
    this.metallic?.draw(key, sprite, alpha < 1 ? depth - .11 : depth - 0.1 / (this.used + 0.5), alpha)
    const effectPose = { x: x + Math.cos(angle) * (bounds.x + bounds.width / 2) * scaleX, y: y + Math.sin(angle) * (bounds.x + bounds.width / 2) * scaleX, angle, width: bounds.width * scaleX, height: bounds.height * scaleY, rear: -bounds.width * scaleX / 2, depth }
    this.drawRarityEffects(car, paint, effectPose, moving, neonColor, alpha, renderedSkin?.id)
    return true
  }

  /** Acquire and order a reusable body; ghosts always sit below solid bodies. */
  private acquireSprite(x: number, y: number, key: string, depth: number, alpha: number): Phaser.GameObjects.Image {
    let sprite = this.sprites[this.used]
    if (!sprite) {
      sprite = this.scene.add.image(x, y, key)
      this.sun?.apply(sprite)
      this.sprites.push(sprite)
    }
    // Keep bodies below overlays but above shadows on the same bridge layer.
    const spriteDepth = alpha < 1 ? depth - .12 : depth - 0.1 / (this.used + 1)
    this.used++
    if (sprite.depth !== spriteDepth) sprite.setDepth(spriteDepth)
    if (sprite.texture.key !== key) sprite.setTexture(key)
    return sprite
  }

  private drawRarityEffects(car: CarId, paint: PaintChoice, pose: PaintEffectPose, moving: boolean,
    neonColor: PaintColor | undefined, alpha: number, skin: VehicleSkinId | undefined): void {
    if (!this.rarityEffects) return
    if (skin === VINTAGE_SKIN_ID) this.rarityEffects.drawLegendarySkin(pose, moving && alpha === 1)
    else if (alpha < 1) this.rarityEffects.draw(car, paint, pose, false, neonColor, alpha)
    else this.rarityEffects.draw(car, paint, pose, moving, neonColor)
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
