import type Phaser from 'phaser'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { VehicleEffectSprites } from './vehicleEffectSprites'
import { rotatedFootprintOutside, type VehicleShadow } from './vehicleRenderer'
import type { WorldBounds } from '@/presentation/environments/groundTexture'

const KEY = 'trackforge-vehicle-soft-shadow'
const MASK = { width: 128, height: 72, inset: 12, corner: 17, feather: 11 }
const SHADOW_DEPTH_OFFSET = .2
const BRIDGE_DEPTH = WORLD_RENDER_DEPTH.upperVehicle - SHADOW_DEPTH_OFFSET
const EDGES_PER_AXIS = 2
const LENGTH_SCALE = MASK.width / (MASK.width - MASK.inset * EDGES_PER_AXIS)
const WIDTH_SCALE = MASK.height / (MASK.height - MASK.inset * EDGES_PER_AXIS)

// Bake a feathered chassis footprint once. Inset is transparent padding around
// the projected silhouette, so the blur does not shrink the car's contact area.
function stageShadow(scene: Phaser.Scene): void {
  if (scene.textures.exists(KEY)) return
  const { width, height, inset, corner, feather } = MASK
  const texture = scene.textures.createCanvas(KEY, width, height)
  if (!texture) throw new Error('Could not create vehicle shadow texture')
  const ctx = texture.context
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = '#020408'
  ctx.globalAlpha = 1 / (EDGES_PER_AXIS * feather + 1)
  for (let step = -feather; step <= feather; step++) {
    const edge = inset + step
    ctx.beginPath()
    ctx.roundRect(edge, edge, width - EDGES_PER_AXIS * edge, height - EDGES_PER_AXIS * edge, corner - step)
    ctx.fill()
  }
  ctx.restore()
  texture.refresh()
}

export class VehicleShadowRenderer extends VehicleEffectSprites {
  constructor(scene: Phaser.Scene) {
    super(scene)
    stageShadow(scene)
  }

  draw(shadow: VehicleShadow, raised: boolean, viewport?: WorldBounds): void {
    const length = shadow.length * LENGTH_SCALE
    const width = shadow.width * WIDTH_SCALE
    // Test the actual feathered texture quad at its projected position, not
    // the vehicle footprint: a shadow can still reach the camera without the car.
    if (viewport && rotatedFootprintOutside(viewport, shadow.center, shadow.angle, length / 2, width / 2)) return
    const image = this.take(KEY, raised ? BRIDGE_DEPTH : WORLD_RENDER_DEPTH.vehicleShadow)
    image.setPosition(shadow.center.x, shadow.center.y).setRotation(shadow.angle)
      .setDisplaySize(length, width)
      .setAlpha(shadow.alpha)
  }
}
