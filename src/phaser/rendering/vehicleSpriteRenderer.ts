import { getCarPaint, type PaintGarage, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { canApplyVehicleFinish, createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type Phaser from 'phaser'
import type { RaceVehicleFinish } from '@/application/multiplayer/nearbyRaceLineup'
import type { GhostPose } from '@/application/race/ghostReplay'
import type { RaceSun } from './raceSun'
import type { PaintEffectPose, PaintRarityEffects } from './paintRarityEffects'
import { VehicleMetallicReflections, type MetallicReflectionLight } from './vehicleMetallicReflections'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, seasonalVehicleBitmap, vehicleBitmapBounds, type SeasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'
import { equippedVehicleSkin, matchesVehicleSkin, MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, type VehicleSkinId, type VehicleSkinOwnership } from '@/domain/progression/vehicleSkins'

import { MonsterTruckTreads } from './monsterTruckTreads'
import { createGhostVehicleArtwork } from './ghostVehicleArtwork'

export const REPLAY_GHOST_ALPHA = .42

/** A test drive only changes this scene's staged body. The next race reads ownership again. */
export function racePlayerSkin(car: CarId, ownership: VehicleSkinOwnership | undefined, trial?: VehicleSkinId): VehicleSkinId | undefined {
  return matchesVehicleSkin(trial, car) ? trial : equippedVehicleSkin(ownership, car)
}

export interface VehicleBodyPainter {
  drawGhost?(pose: GhostPose, scale: number, depth: number): boolean
  draw(car: CarId, x: number, y: number, options: { angle: number; scaleX: number; scaleY: number; depth: number }): boolean
  drawPaint?(car: CarId, paint: PaintChoice, x: number, options: {
    y: number
    angle: number
    scaleX: number
    scaleY: number
    depth: number
    skinId?: VehicleSkinId | undefined
    neonColor?: PaintColor | undefined
  }): boolean
  drawPlayer?(car: CarId, x: number, y: number, options: { angle: number; scaleX: number; scaleY: number; depth: number; moving?: boolean | undefined; speed?: number | undefined }): boolean
}

// Uploaded artwork inherits the base car's lighting profile until it has an authored normal map.
function skinNormalKey(skin: SeasonalVehicleBitmap) {
  if (skin.id === VINTAGE_SKIN_ID) return 'vintage' as const
  return skin.id === MONSTER_TRUCK_SKIN_ID ? skin.id : skin.car
}
const skinTextureKey = (skin: SeasonalVehicleBitmap): string => `trackforge-vehicle-${skin.id.replace(':', '-')}`
const textureKey = (car: CarId): string => `trackforge-vehicle-${car}`
function bodyKey(car: CarId, paint: PaintChoice, skin?: SeasonalVehicleBitmap, finish?: ShopAppearance['finish']): string {
  if (finish) return `trackforge-shop-paint-${car}-${skin?.id ?? 'stock'}-${paint}-${finish}`
  if (paint === 'factory') return skin ? skinTextureKey(skin) : textureKey(car)
  return `trackforge-player-paint-${skin?.id ?? car}-${paint}`
}

interface VehicleRenderOptions {
  ghost?: GhostPose | undefined
  nearbyPaints?: readonly RaceVehicleFinish[] | undefined
  skin?: SeasonalVehicleBitmap | undefined
  sun?: RaceSun | undefined
  rarityEffects?: PaintRarityEffects | undefined
  reflectionLight?: MetallicReflectionLight | undefined
  neonColor?: PaintColor | undefined
  shopTrial?: ShopAppearance | undefined
}

interface VehicleBodyPaint {
  readonly paint: PaintChoice
  readonly finish?: ShopAppearance['finish'] | undefined
}

/** Four shared textures, with a scene-owned pool reused across all race frames. */
export class VehicleSpriteRenderer implements VehicleBodyPainter {
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private readonly available = new Set<CarId>()
  private readonly bounds = new Map(CAR_IDS.map(car => [car, vehicleBitmapBounds(car)]))
  private used = 0
  private readonly playerPaints = new Map<CarId, PaintChoice>()
  private readonly paintKeys = new Set<string>()
  private ghostKey: string | undefined
  private readonly skins = new Map<VehicleSkinId, SeasonalVehicleBitmap>()
  private readonly treads: MonsterTruckTreads | undefined
  private readonly metallic: VehicleMetallicReflections | undefined

  private readonly skin: SeasonalVehicleBitmap | undefined
  private readonly sun: RaceSun | undefined
  private readonly rarityEffects: PaintRarityEffects | undefined
  private readonly neonColor: PaintColor | undefined
  private readonly shopTrial: ShopAppearance | undefined

  constructor(private readonly scene: Phaser.Scene, resolve = getVehicleBitmap, garage?: PaintGarage,
    { ghost, nearbyPaints = [], skin, sun, rarityEffects, reflectionLight, neonColor, shopTrial }: VehicleRenderOptions = {}) {
    this.shopTrial = shopTrial
    this.skin = shopTrial ? this.shopTrialSkin(shopTrial) : skin
    this.sun = sun
    this.rarityEffects = rarityEffects
    this.neonColor = neonColor
    this.metallic = reflectionLight?.dynamic ? new VehicleMetallicReflections(scene, reflectionLight) : undefined
    this.treads = reflectionLight?.dynamic && this.skin?.id === MONSTER_TRUCK_SKIN_ID ? new MonsterTruckTreads(scene) : undefined
    try {
      if (this.skin) this.skins.set(this.skin.id, this.skin)
      this.cacheSkin(ghost?.appearance?.skin)
      for (const item of nearbyPaints) this.cacheSkin(item.skin)
      this.stageVehicles(resolve, garage, nearbyPaints, reflectionLight?.night ?? false)
      if (ghost?.appearance) this.stageGhost(ghost, resolve)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  /** Brake lamps and night beams must follow the same body that was staged at creation. */
  get playerSkinId(): VehicleSkinId | undefined { return this.skin?.id }

  private shopTrialSkin({ car, skin, finish }: ShopAppearance): SeasonalVehicleBitmap | undefined {
    const bitmap = seasonalVehicleBitmap(skin)
    if (bitmap?.car !== car) return undefined
    return finish === 'metallic' && !canApplyVehicleFinish(bitmap.bitmap) ? undefined : bitmap
  }

  private trialFor(car: CarId): ShopAppearance | undefined {
    return this.shopTrial?.car === car ? this.shopTrial : undefined
  }

  private cacheSkin(id: VehicleSkinId | undefined): void {
    if (!id || this.skins.has(id)) return
    const bitmap = seasonalVehicleBitmap(id)
    if (bitmap) this.skins.set(id, bitmap)
  }

  private stageVehicles(resolve: typeof getVehicleBitmap, garage: PaintGarage | undefined,
    nearbyPaints: readonly RaceVehicleFinish[], night: boolean): void {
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
      const local = nearbyPaints.find(choice => choice.local && choice.car === car)
      const appearance = this.trialFor(car) ?? { paint: local?.paint ?? getCarPaint(garage, car).equipped }
      this.playerPaints.set(car, appearance.paint)
      this.stagePaint(car, bitmap, appearance, this.skin?.car === car ? this.skin : undefined, night)
      for (const peer of nearbyPaints) {
        if (peer.car !== car || peer.local) continue
        this.stagePaint(car, bitmap, { paint: peer.paint }, this.matchSkin(car, peer.skin), night)
      }
    }
  }

  private stageGhost(ghost: GhostPose, resolve: typeof getVehicleBitmap): void {
    const skin = this.matchSkin(ghost.car, ghost.appearance?.skin)
    const bitmap = skin?.bitmap ?? resolve(ghost.car)
    if (!bitmap) return
    const key = `trackforge-ghost-${skin?.id ?? ghost.car}`
    if (!this.scene.textures.addCanvas(key, createGhostVehicleArtwork(bitmap))) {
      throw new Error(`Could not register ghost artwork for ${ghost.car}`)
    }
    this.ghostKey = key
  }

  private stageSkins(car: CarId): void {
    const { scene } = this
    for (const vehicleSkin of this.skins.values()) {
      if (vehicleSkin.car !== car) continue
      const key = skinTextureKey(vehicleSkin)
      if (!scene.textures.exists(key) && !scene.textures.addImage(key, vehicleSkin.bitmap)) throw new Error(`Could not register seasonal vehicle artwork: ${vehicleSkin.id}`)
      this.sun?.texture(key, skinNormalKey(vehicleSkin))
    }
  }

  private matchSkin(car: CarId, id?: VehicleSkinId): SeasonalVehicleBitmap | undefined {
    const skin = id && this.skins.get(id)
    return skin?.car === car ? skin : undefined
  }

  private stagePaint(car: CarId, bitmap: HTMLImageElement, { paint, finish }: VehicleBodyPaint, skin: SeasonalVehicleBitmap | undefined, night: boolean): void {
    if (paint === 'factory' && !finish) return
    const { scene, metallic } = this
    const key = bodyKey(car, paint, skin, finish)
    if (scene.textures.exists(key)) return
    const artwork = createPaintedVehicleBitmap(skin?.bitmap ?? bitmap, car, paint, {
      skin: skin?.id, night, finish, onMetallicMask: metallic ? mask => metallic.stage(key, mask) : undefined,
    })
    if (!scene.textures.addCanvas(key, artwork)) throw new Error(`Could not register vehicle paint for ${car}`)
    this.paintKeys.add(key)
    this.sun?.texture(key, skin ? skinNormalKey(skin) : car)
  }

  beginFrame(deltaSeconds = 0, running = false): void {
    this.used = 0
    this.treads?.beginFrame(deltaSeconds, running)
    this.metallic?.beginFrame()
    this.rarityEffects?.beginFrame(deltaSeconds, running)
  }

  draw(car: CarId, x: number, y: number, { angle, scaleX, scaleY, depth }: { angle: number; scaleX: number; scaleY: number; depth: number }): boolean {
    return this.drawBody(car, x, y, { angle, scaleX, scaleY, depth })
  }

  drawPaint(car: CarId, paint: PaintChoice, x: number, { y, angle, scaleX, scaleY, depth, skinId, neonColor }: {
    y: number
    angle: number
    scaleX: number
    scaleY: number
    depth: number
    skinId?: VehicleSkinId | undefined
    neonColor?: PaintColor | undefined
  }): boolean {
    return this.drawBody(car, x, y, { angle, scaleX, scaleY, depth, skin: this.matchSkin(car, skinId), paint, moving: true, neonColor })
  }

  drawPlayer(car: CarId, x: number, y: number, { angle, scaleX, scaleY, depth, moving = true, speed }: {
    angle: number
    scaleX: number
    scaleY: number
    depth: number
    moving?: boolean | undefined
    speed?: number | undefined
  }): boolean {
    const skin = this.skin?.car === car ? this.skin : undefined
    return this.drawBody(car, x, y, {
      angle, scaleX, scaleY, depth, skin, paint: this.playerPaints.get(car) ?? 'factory',
      moving, neonColor: this.neonColor, treadSpeed: speed, shopTrial: this.trialFor(car),
    })
  }

  drawGhost(pose: GhostPose, scale: number, depth: number): boolean {
    const appearance = pose.appearance
    if (!appearance || !this.ghostKey) return false
    const { paint, skin: skinId } = appearance
    const skin = this.matchSkin(pose.car, skinId)
    if (this.ghostKey !== `trackforge-ghost-${skin?.id ?? pose.car}`) return false
    return this.drawBody(pose.car, pose.x, pose.y, { angle: pose.angle, scaleX: scale, scaleY: scale, depth, skin, paint, moving: false, alpha: REPLAY_GHOST_ALPHA })
  }

  private drawBody(car: CarId, x: number, y: number, { angle, scaleX, scaleY, depth, skin: renderedSkin, paint = 'factory', moving = false, neonColor, alpha = 1, treadSpeed, shopTrial }: {
    angle: number
    scaleX: number
    scaleY: number
    depth: number
    skin?: SeasonalVehicleBitmap | undefined
    paint?: PaintChoice | undefined
    moving?: boolean | undefined
    neonColor?: PaintColor | undefined
    alpha?: number | undefined
    treadSpeed?: number | undefined
    shopTrial?: ShopAppearance | undefined
  }): boolean {
    if (!this.available.has(car)) return false
    const ghost = alpha < 1
    const key = ghost ? bodyKey(car, paint, renderedSkin) : this.stagedBodyKey(car, paint, renderedSkin, shopTrial?.finish)
    const bounds = renderedSkin?.bounds ?? this.bounds.get(car)
    if (!bounds) throw new Error(`Missing vehicle bounds for ${car}`)
    const renderedKey = this.renderedBodyKey(car, key, renderedSkin, ghost)
    const sprite = this.acquireSprite(x, y, renderedKey, depth, alpha)
    if (this.sun) sprite.setLighting(!ghost)
    sprite.setOrigin(-bounds.x / bounds.width, 0.5)
      .setPosition(x, y).setRotation(angle)
      .setDisplaySize(bounds.width * scaleX, bounds.height * scaleY)
      .setAlpha(ghost ? 1 : alpha).setVisible(true)
    if (ghost) return true
    if (renderedSkin?.id === MONSTER_TRUCK_SKIN_ID && treadSpeed !== undefined) this.treads?.draw(sprite, key, treadSpeed)
    this.metallic?.draw(key, sprite, depth - 0.1 / (this.used + 0.5), alpha)
    const effectPose = { x: x + Math.cos(angle) * (bounds.x + bounds.width / 2) * scaleX, y: y + Math.sin(angle) * (bounds.x + bounds.width / 2) * scaleX, angle, width: bounds.width * scaleX, height: bounds.height * scaleY, rear: -bounds.width * scaleX / 2, depth }
    this.drawPaintEffects(car, paint, effectPose, { moving, neonColor, alpha, skin: renderedSkin?.id, shopTrial })
    return true
  }

  private stagedBodyKey(car: CarId, paint: PaintChoice, skin: SeasonalVehicleBitmap | undefined, finish?: ShopAppearance['finish']): string {
    const key = bodyKey(car, paint, skin, finish)
    if (!this.scene.textures.exists(key)) throw new Error(`Missing staged vehicle texture for ${car}`)
    return key
  }

  private renderedBodyKey(car: CarId, key: string, skin: SeasonalVehicleBitmap | undefined, ghost: boolean): string {
    if (ghost) return this.ghostKey ?? key
    return this.sun?.texture(key, skin ? skinNormalKey(skin) : car) ?? key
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

  private drawPaintEffects(car: CarId, paint: PaintChoice, pose: PaintEffectPose, { moving, neonColor, alpha, skin, shopTrial }: {
    moving: boolean
    neonColor: PaintColor | undefined
    alpha: number
    skin: VehicleSkinId | undefined
    shopTrial: ShopAppearance | undefined
  }): void {
    if (!this.rarityEffects) return
    if (skin !== undefined) this.rarityEffects.drawLegendarySkin(pose, moving && alpha === 1, skin)
    if (shopTrial) {
      if (shopTrial.neon) this.rarityEffects.drawNeon(pose, shopTrial.neon, alpha)
      return
    }
    // Legendary trails replace glitter for solid cars.
    if (paint !== 'factory') this.rarityEffects.draw(car, paint, pose, { moving: !skin && moving && alpha === 1, neonColor, alpha })
  }

  endFrame(): void {
    this.treads?.endFrame()
    this.metallic?.endFrame()
    this.rarityEffects?.endFrame()
    for (let index = this.used; index < this.sprites.length; index++) this.sprites[index]?.setVisible(false)
  }

  destroy(): void {
    for (const sprite of this.sprites.splice(0)) sprite.destroy()
    if (this.ghostKey) this.scene.textures.remove(this.ghostKey)
    this.ghostKey = undefined
    for (const key of this.paintKeys) this.scene.textures.remove(key)
    this.paintKeys.clear()
    this.playerPaints.clear()
    this.treads?.destroy()
    this.metallic?.destroy()
    this.rarityEffects?.destroy()
    this.used = 0
  }
}
