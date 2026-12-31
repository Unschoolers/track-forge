import type Phaser from 'phaser'
import { CAR_IDS, type CarId } from '@/domain/model'
import { getVehicleBitmap } from '@/presentation/vehicleBitmapArt'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { VehicleEffectSprites } from './vehicleEffectSprites'
import { rotatedFootprintOutside, type VehicleShadow } from './vehicleRenderer'
import type { WorldBounds } from '@/presentation/environments/groundTexture'

const shadowKey = (car: CarId) => `trackforge-vehicle-soft-shadow-${car}`
const MASK = { width: 128, height: 72, inset: 12 }
const SHADOW_EDGE = { feather: 4.2, core: 1.5, featherAlpha: .65, coreAlpha: .9 }
const SHADOW_DEPTH_OFFSET = .2
const BRIDGE_DEPTH = WORLD_RENDER_DEPTH.upperVehicle - SHADOW_DEPTH_OFFSET
const EDGES_PER_AXIS = 2
const LENGTH_SCALE = MASK.width / (MASK.width - MASK.inset * EDGES_PER_AXIS)
const WIDTH_SCALE = MASK.height / (MASK.height - MASK.inset * EDGES_PER_AXIS)

// Bake the real chassis silhouette once, including a soft penumbra and a
// compact contact core. A single tiny texture per car replaces the generic
// rectangular shadow without adding per-frame passes or filtering.
type ShadowTextures = Pick<Phaser.Textures.TextureManager, 'exists' | 'createCanvas'>

function stageShadow(textures: ShadowTextures, car: CarId): void {
  const key = shadowKey(car)
  if (textures.exists(key)) return
  const bitmap = getVehicleBitmap(car)
  if (!bitmap) throw new Error(`Missing vehicle shadow artwork for ${car}`)
  const { width, height, inset } = MASK
  const texture = textures.createCanvas(key, width, height)
  if (!texture) throw new Error('Could not create vehicle shadow texture')
  const ctx = texture.context
  const innerWidth = width - EDGES_PER_AXIS * inset
  const innerHeight = height - EDGES_PER_AXIS * inset
  ctx.save()
  ctx.filter = `blur(${SHADOW_EDGE.feather}px)`
  ctx.globalAlpha = SHADOW_EDGE.featherAlpha
  ctx.drawImage(bitmap, inset, inset, innerWidth, innerHeight)
  ctx.filter = `blur(${SHADOW_EDGE.core}px)`
  ctx.globalAlpha = SHADOW_EDGE.coreAlpha
  ctx.drawImage(bitmap, inset, inset, innerWidth, innerHeight)
  ctx.restore()
  ctx.save()
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = '#080d16'
  ctx.fillRect(0, 0, width, height)
  ctx.restore()
  texture.refresh()
}

export function* prepareVehicleShadowTextures(textures: ShadowTextures): Generator<void> {
  for (const car of CAR_IDS) {
    stageShadow(textures, car)
    yield
  }
}

const DAY_SHADOWS_PER_VEHICLE = 2

export class VehicleShadowRenderer extends VehicleEffectSprites {
  constructor(scene: Phaser.Scene) {
    super(scene)
    for (const car of CAR_IDS) stageShadow(scene.textures, car)
  }

  reserveVehicles(count: number, night: boolean): void {
    this.reserve(count * (night ? 1 : DAY_SHADOWS_PER_VEHICLE), shadowKey(CAR_IDS[0]))
  }

  draw(shadow: VehicleShadow, raised: boolean, viewport?: WorldBounds): void {
    const length = shadow.length * LENGTH_SCALE
    const width = shadow.width * WIDTH_SCALE
    // Test the actual feathered texture quad at its projected position, not
    // the vehicle footprint: a shadow can still reach the camera without the car.
    if (viewport && rotatedFootprintOutside(viewport, shadow.center, shadow.angle, length / 2, width / 2)) return
    const image = this.take(shadowKey(shadow.car), raised ? BRIDGE_DEPTH : WORLD_RENDER_DEPTH.vehicleShadow)
    image.setPosition(shadow.center.x, shadow.center.y).setRotation(shadow.angle)
      .setDisplaySize(length, width)
      .setAlpha(shadow.alpha)
  }
}
