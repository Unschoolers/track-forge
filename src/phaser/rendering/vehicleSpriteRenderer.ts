import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import { raceShopAppearance } from '@/application/race/raceShopAppearance'
import type { AppSnapshot } from '@/application/appState'
import type { RaceSetup } from '@/application/race/raceSession'
import { registerRaceBody } from './vehicleFiltering'
import { getCarPaint, type PaintGarage, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { shopAppearanceWithTrial, type ShopAppearance } from '@/domain/progression/shopAppearance'
import { finishStyle } from '@/presentation/metallicVehicleFinish'
import { canApplyVehicleFinish, createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type Phaser from 'phaser'
import type { RaceVehicleFinish } from '@/application/multiplayer/nearbyRaceLineup'
import type { GhostPose } from '@/application/race/ghostReplay'
import type { RaceSun } from './raceSun'
import type { PaintEffectPose, PaintRarityEffects } from './paintRarityEffects'
import { VehicleMetallicReflections, type MetallicReflectionLight } from './vehicleMetallicReflections'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap, seasonalVehicleBitmap, vehicleArtworkDescriptor, vehicleBitmapBounds, type SeasonalVehicleBitmap } from '@/presentation/vehicleBitmapArt'
import { equippedVehicleSkin, isStudioSkinId, matchesVehicleSkin, MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, type VehicleSkinId, type VehicleSkinOwnership } from '@/domain/progression/vehicleSkins'

import { MonsterTruckTreads } from './monsterTruckTreads'
import { createGhostVehicleArtwork } from './ghostVehicleArtwork'

const REFLECTION_DEPTH_RANGE = 0.1
const REFLECTION_ORDINAL_OFFSET = 0.5
const HALF_BODY_WIDTH = 0.5

/** A test drive only changes this scene's staged body. The next race reads ownership again. */
export function racePlayerAppearance(snapshot: AppSnapshot, setup: RaceSetup | null) {
  const car = setup?.car ?? snapshot.preferences.car
  const skinTrial = setup?.skinTrial
  if (!skinTrial) return raceShopAppearance(snapshot, car)
  return equippedShopAppearance({ car, garage: snapshot.quests?.ledger.paintGarage,
    skin: racePlayerSkin(car, snapshot.quests, skinTrial), wallet: undefined })
}

export function racePlayerSkin(car: CarId, ownership: VehicleSkinOwnership | undefined, trial?: VehicleSkinId): VehicleSkinId | undefined {
  return matchesVehicleSkin(trial, car) ? trial : equippedVehicleSkin(ownership, car)
}

interface VehicleSpritePose {
  readonly angle: number
  readonly scaleX: number
  readonly scaleY: number
  readonly depth: number
}

interface PaintedVehiclePose extends VehicleSpritePose {
  readonly y: number
  readonly skinId?: VehicleSkinId | undefined
  readonly neonColor?: PaintColor | undefined
  readonly slot?: number | undefined
}

interface StockVehicleSpritePose extends VehicleSpritePose {
  readonly opacity?: number | undefined
}

interface VehicleBodyOptions extends StockVehicleSpritePose {
  readonly skin?: SeasonalVehicleBitmap | undefined
  readonly paint?: PaintChoice | undefined
  readonly moving?: boolean | undefined
  readonly neon?: PaintColor | undefined
  readonly finish?: ShopAppearance['finish'] | undefined
  readonly ghost?: boolean | undefined
  readonly treadSpeed?: number | undefined
}

export interface VehicleBodyPainter {
  drawGhost?(pose: GhostPose, scale: number, depth: number): boolean
  /** The stock bitmap can be skipped outside its artwork bounds without changing body order. */
  skipStockBody?(car: CarId): void
  draw(car: CarId, x: number, y: number, options: StockVehicleSpritePose): boolean
  drawPaint?(car: CarId, paint: PaintChoice, x: number, options: PaintedVehiclePose): boolean
  drawPlayer?(car: CarId, x: number, y: number, options: VehicleSpritePose & { moving?: boolean | undefined; speed?: number | undefined }): boolean
}

const skinTextureKey = (skin: SeasonalVehicleBitmap): string => `trackforge-vehicle-${skin.id.replace(':', '-')}`
const textureKey = (car: CarId): string => `trackforge-vehicle-${car}`
function bodyKey(car: CarId, paint: PaintChoice, skin?: SeasonalVehicleBitmap, finish?: ShopAppearance['finish']): string {
  if (finish) return `trackforge-shop-paint-${car}-${skin?.id ?? 'stock'}-${paint}-${finish}`
  if (paint === 'factory') return skin ? skinTextureKey(skin) : textureKey(car)
  return `trackforge-player-paint-${skin?.id ?? car}-${paint}`
}

interface VehicleRenderOptions {
  renderPixelRatio?: number
  ghost?: GhostPose | undefined
  nearbyPaints?: readonly RaceVehicleFinish[] | undefined
  loadNearbySkin?: (id: VehicleSkinId) => Promise<void>
  skin?: SeasonalVehicleBitmap | undefined
  sun?: RaceSun | undefined
  rarityEffects?: PaintRarityEffects | undefined
  reflectionLight?: MetallicReflectionLight | undefined
  playerAppearance?: ShopAppearance | undefined
  shopTrial?: ShopAppearance | undefined
}

interface VehicleBodyPaint {
  readonly paint: PaintChoice
  readonly finish?: ShopAppearance['finish'] | undefined
  readonly neon?: PaintColor | undefined
}

interface RemoteVehicleArtwork extends VehicleBodyPaint {
  readonly car: CarId
  readonly skin?: SeasonalVehicleBitmap | undefined
}

function fixedBody(skin: SeasonalVehicleBitmap | undefined): boolean {
  return Boolean(skin && (skin.id === SLEIGH_SKIN_ID || !canApplyVehicleFinish(skin.bitmap)))
}

function hasRemoteReflections(peers: readonly RaceVehicleFinish[] | undefined): boolean {
  return peers?.some(peer => !peer.local && peer.nearbyAppearance?.car === peer.car && peer.nearbyAppearance.finish !== 'matte') ?? false
}

/** Four shared textures, with a scene-owned pool reused across all race frames. */
export class VehicleSpriteRenderer implements VehicleBodyPainter {
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private readonly available = new Set<CarId>()
  private readonly bounds = new Map(CAR_IDS.map(car => [car, vehicleBitmapBounds(car)]))
  private used = 0
  private bodyOrdinal = 0
  private readonly playerPaints = new Map<CarId, VehicleBodyPaint>()
  private readonly remotePaints = new Map<number, RemoteVehicleArtwork>()
  private readonly renderPixelRatio: number | undefined
  private readonly loadNearbySkin: VehicleRenderOptions['loadNearbySkin']
  private readonly paintKeys = new Set<string>()
  private readonly litBodyKeys = new Map<string, string>()
  private ghostKey: string | undefined
  private readonly skins = new Map<VehicleSkinId, SeasonalVehicleBitmap>()
  private readonly treads: MonsterTruckTreads | undefined
  private readonly reflections: VehicleMetallicReflections | undefined

  private readonly skin: SeasonalVehicleBitmap | undefined
  private readonly sun: RaceSun | undefined
  private readonly rarityEffects: PaintRarityEffects | undefined
  private readonly shopTrial: ShopAppearance | undefined

  constructor(private readonly scene: Phaser.Scene, resolve = getVehicleBitmap, garage?: PaintGarage, options: VehicleRenderOptions = {}) {
    const { skin, sun, rarityEffects, reflectionLight, playerAppearance, shopTrial } = options
    this.loadNearbySkin = options.loadNearbySkin
    this.renderPixelRatio = options.renderPixelRatio
    this.shopTrial = shopTrial
    this.skin = shopTrial ? this.shopTrialSkin(shopTrial) : skin
    this.sun = sun
    this.rarityEffects = rarityEffects
    const finish = shopAppearanceWithTrial(playerAppearance, shopTrial)?.finish ?? 'matte'
    const reflective = finishStyle(finish) || hasRemoteReflections(options.nearbyPaints)
    this.reflections = reflectionLight?.dynamic && reflective ? new VehicleMetallicReflections(scene, reflectionLight) : undefined
    this.treads = reflectionLight?.dynamic && this.skin?.id === MONSTER_TRUCK_SKIN_ID ? new MonsterTruckTreads(scene) : undefined
    try {
      this.stageRaceArtwork(resolve, garage, options)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  private stageRaceArtwork(resolve: typeof getVehicleBitmap, garage: PaintGarage | undefined,
    { ghost, nearbyPaints = [], playerAppearance, reflectionLight }: VehicleRenderOptions): void {
    if (this.skin) this.skins.set(this.skin.id, this.skin)
    this.cacheSkin(ghost?.appearance?.skin)
    for (const item of nearbyPaints) this.cacheSkin(item.nearbyAppearance?.skin ?? item.skin)
    this.stageVehicles(resolve, garage, { nearbyPaints, playerAppearance, night: reflectionLight?.night ?? false })
    if (ghost?.appearance) this.stageGhost(ghost, resolve)
  }

  /** Brake lamps and night beams must follow the same body that was staged at creation. */
  get playerSkinId(): VehicleSkinId | undefined { return this.skin?.id }

  /** Resolve the actual staged remote body, including asynchronous Studio fallback. */
  nearbySkinId(car: CarId, slot: number | undefined, requested?: VehicleSkinId): VehicleSkinId | undefined {
    const remote = slot === undefined ? undefined : this.remotePaints.get(slot)
    return remote?.car === car ? remote.skin?.id : this.matchSkin(car, requested)?.id
  }

  private shopTrialSkin({ car, skin, finish }: ShopAppearance): SeasonalVehicleBitmap | undefined {
    const bitmap = seasonalVehicleBitmap(skin)
    if (bitmap?.car !== car) return undefined
    return finish !== 'matte' && !canApplyVehicleFinish(bitmap.bitmap) ? undefined : bitmap
  }

  private trialFor(car: CarId): ShopAppearance | undefined {
    return this.shopTrial?.car === car ? this.shopTrial : undefined
  }

  private cacheSkin(id: VehicleSkinId | undefined): void {
    if (!id || this.skins.has(id)) return
    const bitmap = seasonalVehicleBitmap(id)
    if (bitmap) this.skins.set(id, bitmap)
  }

  private stageVehicles(resolve: typeof getVehicleBitmap, garage: PaintGarage | undefined, { nearbyPaints, playerAppearance, night }: {
    nearbyPaints: readonly RaceVehicleFinish[]; playerAppearance: ShopAppearance | undefined; night: boolean
  }): void {
    const { scene } = this
    for (const car of CAR_IDS) {
      const bitmap = resolve(car)
      if (!bitmap) continue
      const key = textureKey(car)
      if (!registerRaceBody(scene.textures, key, bitmap, this.renderPixelRatio)) {
        throw new Error(`Could not register vehicle artwork for ${car}`)
      }
      this.stageBodyLighting(key, car)
      this.available.add(car)
      this.stageSkinsForCar(car)
      const local = nearbyPaints.find(choice => choice.local && choice.car === car)
      const skin = this.skin?.car === car ? this.skin : undefined
      const appearance = this.playerBodyPaint(car, garage, playerAppearance, skin, local?.paint)
      this.playerPaints.set(car, appearance)
      this.stagePaint(car, bitmap, appearance, skin, night)
      for (const peer of nearbyPaints) {
        if (peer.car !== car || peer.local) continue
        this.stageRemotePaint(peer, bitmap, night)
      }
    }
  }

  private playerBodyPaint(car: CarId, garage: PaintGarage | undefined, appearance: ShopAppearance | undefined,
    skin: SeasonalVehicleBitmap | undefined, sharedPaint: PaintChoice | undefined): VehicleBodyPaint {
    const trial = this.trialFor(car)
    const selected = shopAppearanceWithTrial(appearance?.car === car ? appearance : undefined, trial)
    const neon = selected?.neon
    if (fixedBody(skin)) return { paint: 'factory', neon }
    const paint = trial?.paint ?? sharedPaint ?? selected?.paint ?? getCarPaint(garage, car).equipped
    const finish = trial || selected?.finish !== 'matte' ? selected?.finish : undefined
    return { paint, finish, neon }
  }

  private stageRemotePaint(peer: RaceVehicleFinish, bitmap: HTMLImageElement, night: boolean): void {
    const { car, slot } = peer
    const appearance = peer.nearbyAppearance?.car === car ? peer.nearbyAppearance : undefined
    const id = appearance?.skin ?? peer.skin
    const skin = this.matchSkin(car, id)
    if (!skin && isStudioSkinId(id) && matchesVehicleSkin(id, car) && slot !== undefined) {
      // Until the uploaded mask is available, a stock finish could misrepresent fixed artwork.
      const fallback: RemoteVehicleArtwork = { car, paint: 'factory', neon: appearance?.neon }
      this.remotePaints.set(slot, fallback)
      void this.loadNearbySkin?.(id).then(() => {
        if (this.remotePaints.get(slot) !== fallback) return
        const loaded = seasonalVehicleBitmap(id)
        if (loaded?.car !== car || loaded.id !== id) throw new Error('Unexpected Nearby vehicle artwork.')
        this.stageSkin(loaded)
        this.applyRemotePaint(peer, bitmap, night, appearance, loaded)
      }).catch(error => console.warn('Could not load Nearby vehicle artwork.', error))
      return
    }
    this.applyRemotePaint(peer, bitmap, night, appearance, skin)
  }

  private applyRemotePaint({ car, slot, paint }: RaceVehicleFinish, bitmap: HTMLImageElement, night: boolean,
    appearance: ShopAppearance | undefined, skin?: SeasonalVehicleBitmap): void {
    const compatible = !fixedBody(skin)
    const body: RemoteVehicleArtwork = {
      car, skin,
      paint: compatible ? appearance?.paint ?? paint : 'factory',
      finish: compatible && appearance?.finish !== 'matte' ? appearance?.finish : undefined,
      neon: appearance?.neon,
    }
    this.stagePaint(car, bitmap, body, skin, night)
    if (slot !== undefined) this.remotePaints.set(slot, body)
  }

  private stageGhost(ghost: GhostPose, resolve: typeof getVehicleBitmap): void {
    const skin = this.matchSkin(ghost.car, ghost.appearance?.skin)
    const bitmap = skin?.bitmap ?? resolve(ghost.car)
    if (!bitmap) return
    const key = `trackforge-ghost-${skin?.id ?? ghost.car}`
    if (!registerRaceBody(this.scene.textures, key, createGhostVehicleArtwork(bitmap), this.renderPixelRatio)) {
      throw new Error(`Could not register ghost artwork for ${ghost.car}`)
    }
    this.ghostKey = key
  }

  private stageSkinsForCar(car: CarId): void {
    for (const skin of this.skins.values()) if (skin.car === car) this.stageSkin(skin)
  }

  private stageSkin(skin: SeasonalVehicleBitmap): void {
    const key = skinTextureKey(skin)
    const textures = this.scene.textures
    if (!registerRaceBody(textures, key, skin.bitmap, this.renderPixelRatio)) throw new Error(`Could not register seasonal vehicle artwork: ${skin.id}`)
    this.stageBodyLighting(key, skin.car, skin)
  }

  private stageBodyLighting(key: string, car: CarId, skin?: SeasonalVehicleBitmap): void {
    if (!this.sun || this.litBodyKeys.has(key)) return
    const descriptor = vehicleArtworkDescriptor(car, skin?.id)
    // A loaded custom body may be supplied without a registered normal. Never
    // attach the stock map to a different silhouette or a fallback descriptor.
    if (descriptor.skin !== skin?.id || !descriptor.normal) return
    this.litBodyKeys.set(key, this.sun.texture(key, descriptor.normal.key))
  }

  private matchSkin(car: CarId, id?: VehicleSkinId): SeasonalVehicleBitmap | undefined {
    const skin = id && this.skins.get(id)
    return skin?.car === car ? skin : undefined
  }

  private stagePaint(car: CarId, bitmap: HTMLImageElement, { paint, finish }: VehicleBodyPaint, skin: SeasonalVehicleBitmap | undefined, night: boolean): void {
    if (paint === 'factory' && !finish) return
    const { scene, reflections } = this
    const style = finishStyle(finish ?? 'matte')
    const key = bodyKey(car, paint, skin, finish)
    if (!scene.textures.exists(key)) {
      const artwork = createPaintedVehicleBitmap(skin?.bitmap ?? bitmap, { car, paint, skin: skin?.id, finish: finish ?? 'matte' }, {
        night, onMetallicMask: reflections && style ? mask => reflections.stage(key, mask, style) : undefined,
      })
      if (!registerRaceBody(scene.textures, key, artwork, this.renderPixelRatio)) throw new Error(`Could not register vehicle paint for ${car}`)
      this.paintKeys.add(key)
    }
    this.stageBodyLighting(key, car, skin)
  }

  beginFrame(deltaSeconds = 0, running = false): void {
    this.used = 0
    this.bodyOrdinal = 0
    this.treads?.beginFrame(deltaSeconds, running)
    this.reflections?.beginFrame()
    this.rarityEffects?.beginFrame(deltaSeconds, running)
  }

  draw(car: CarId, x: number, y: number, pose: StockVehicleSpritePose): boolean {
    return this.drawBody(car, x, y, pose)
  }

  skipStockBody(car: CarId): void {
    // Missing stock art would have used the vector fallback, not a sprite ordinal.
    if (this.available.has(car)) this.bodyOrdinal++
  }

  drawPaint(car: CarId, paint: PaintChoice, x: number, pose: PaintedVehiclePose): boolean {
    const { y, angle, scaleX, scaleY, depth, skinId, slot } = pose
    const remote = slot === undefined ? undefined : this.remotePaints.get(slot)
    if (remote?.car === car) return this.drawBody(car, x, y, { ...remote, angle, scaleX, scaleY, depth, moving: true })
    return this.drawBody(car, x, y, { angle, scaleX, scaleY, depth, skin: this.matchSkin(car, skinId), paint, moving: true })
  }

  drawPlayer(car: CarId, x: number, y: number, { angle, scaleX, scaleY, depth, moving = true, speed }: VehicleSpritePose & {
    moving?: boolean | undefined
    speed?: number | undefined
  }): boolean {
    const skin = this.skin?.car === car ? this.skin : undefined
    return this.drawBody(car, x, y, {
      ...this.playerPaints.get(car), angle, scaleX, scaleY, depth, skin, moving, treadSpeed: speed,
    })
  }

  drawGhost(pose: GhostPose, scale: number, depth: number): boolean {
    const appearance = pose.appearance
    if (!appearance || !this.ghostKey) return false
    const { paint, skin: skinId } = appearance
    const skin = this.matchSkin(pose.car, skinId)
    if (this.ghostKey !== `trackforge-ghost-${skin?.id ?? pose.car}`) return false
    // The staged ghost silhouette already carries its own opacity.
    return this.drawBody(pose.car, pose.x, pose.y, { angle: pose.angle, scaleX: scale, scaleY: scale, depth, skin, paint, ghost: true })
  }

  private drawBody(car: CarId, x: number, y: number, options: VehicleBodyOptions): boolean {
    if (!this.available.has(car)) return false
    const { angle, scaleX, scaleY, depth, skin, paint = 'factory', finish, opacity = 1, ghost = false } = options
    const key = ghost ? bodyKey(car, paint, skin) : this.stagedBodyKey(car, paint, skin, finish)
    const bounds = this.bodyBounds(car, skin)
    const sprite = this.acquireSprite(x, y, key, depth, ghost)
    sprite.setOrigin(-bounds.x / bounds.width, 0.5)
      .setPosition(x, y).setRotation(angle)
      .setDisplaySize(bounds.width * scaleX, bounds.height * scaleY)
      .setAlpha(opacity).setVisible(true)
    if (!ghost) this.drawBodyEffects(sprite, key, bounds, options, opacity)
    return true
  }

  private drawBodyEffects(sprite: Phaser.GameObjects.Image, key: string, bounds: ReturnType<typeof vehicleBitmapBounds>, options: VehicleBodyOptions, opacity: number): void {
    const { angle, scaleX, scaleY, depth, skin, neon, moving, treadSpeed } = options
    if (skin?.id === MONSTER_TRUCK_SKIN_ID && treadSpeed !== undefined) this.treads?.draw(sprite, key, treadSpeed)
    this.reflections?.draw(key, sprite, depth - REFLECTION_DEPTH_RANGE / (this.bodyOrdinal + REFLECTION_ORDINAL_OFFSET), opacity)
    if (!skin && !neon) return
    const centerOffset = (bounds.x + bounds.width * HALF_BODY_WIDTH) * scaleX
    const effectPose: PaintEffectPose = {
      x: sprite.x + Math.cos(angle) * centerOffset, y: sprite.y + Math.sin(angle) * centerOffset,
      angle, width: bounds.width * scaleX, height: bounds.height * scaleY, rear: -bounds.width * scaleX * HALF_BODY_WIDTH, depth,
    }
    if (skin) this.rarityEffects?.drawLegendarySkin(effectPose, Boolean(moving), skin.id)
    if (neon) this.rarityEffects?.drawNeon(effectPose, neon)
  }

  private bodyBounds(car: CarId, skin: SeasonalVehicleBitmap | undefined) {
    const bounds = skin?.bounds ?? this.bounds.get(car)
    if (!bounds) throw new Error(`Missing vehicle bounds for ${car}`)
    return bounds
  }

  private stagedBodyKey(car: CarId, paint: PaintChoice, skin: SeasonalVehicleBitmap | undefined, finish?: ShopAppearance['finish']): string {
    const key = bodyKey(car, paint, skin, finish)
    if (!this.scene.textures.exists(key)) throw new Error(`Missing staged vehicle texture for ${car}`)
    return key
  }

  /** Acquire and order a reusable body; ghosts always sit below solid bodies. */
  private acquireSprite(x: number, y: number, key: string, depth: number, ghost: boolean): Phaser.GameObjects.Image {
    const litKey = ghost ? undefined : this.litBodyKeys.get(key)
    const renderedKey = ghost ? this.ghostKey ?? key : litKey ?? key
    let sprite = this.sprites[this.used]
    if (!sprite) {
      sprite = this.scene.add.image(x, y, renderedKey)
      this.sun?.apply(sprite)
      this.sprites.push(sprite)
    }
    // Keep bodies below overlays but above shadows on the same bridge layer.
    this.bodyOrdinal++
    const spriteDepth = ghost ? depth - .12 : depth - 0.1 / this.bodyOrdinal
    this.used++
    if (sprite.depth !== spriteDepth) sprite.setDepth(spriteDepth)
    if (sprite.texture.key !== renderedKey) sprite.setTexture(renderedKey)
    if (this.sun) sprite.setLighting(litKey !== undefined)
    return sprite
  }

  endFrame(): void {
    this.treads?.endFrame()
    this.reflections?.endFrame()
    this.rarityEffects?.endFrame()
    for (let index = this.used; index < this.sprites.length; index++) {
      const sprite = this.sprites[index]
      if (sprite?.visible) sprite.setVisible(false)
    }
  }

  destroy(): void {
    for (const sprite of this.sprites.splice(0)) sprite.destroy()
    if (this.ghostKey) this.scene.textures.remove(this.ghostKey)
    this.ghostKey = undefined
    for (const key of this.paintKeys) this.scene.textures.remove(key)
    this.paintKeys.clear()
    this.litBodyKeys.clear()
    this.playerPaints.clear()
    this.remotePaints.clear()
    this.treads?.destroy()
    this.reflections?.destroy()
    this.rarityEffects?.destroy()
    this.used = 0
    this.bodyOrdinal = 0
  }
}
