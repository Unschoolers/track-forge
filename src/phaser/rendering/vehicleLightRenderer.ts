import type Phaser from 'phaser'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { VehicleEffectSprites } from './vehicleEffectSprites'
import type { VehicleLightTransform } from './vehicleRenderer'

const GLOW = { size: 64, scale: 1.35, coreStop: .22, haloStop: .55 }
const RADIUS_TO_DIAMETER = 2
const RGB_HEX = { radix: 16, digits: 6 }
const FRONT = { key: 'trackforge-headlight-glow', color: 0xfff2b2, radius: 3.2, alpha: .12 }
const REAR = { key: 'trackforge-taillight-glow', color: 0xff2438, radius: 5, alpha: .2 }
const BRAKE = { ...REAR, radius: 9, alpha: .42 }
type Fixture = typeof FRONT
type DrawFixture = (x: number, y: number, style: Fixture) => void

/** Keep preview and race lamp placement and brake response in sync. */
export function drawVehicleFixtures(lights: readonly VehicleLightTransform[], draw: DrawFixture): void {
  for (const vehicle of lights) {
    for (const light of vehicle.headlights) draw(light.x, light.y, FRONT)
    const rear = vehicle.braking ? BRAKE : REAR
    for (const light of vehicle.taillights) draw(light.x, light.y, rear)
  }
}

type GlowTextures = Pick<Phaser.Textures.TextureManager, 'exists' | 'createCanvas'>

function stageGlow(textures: GlowTextures, { key, color }: Fixture): void {
  if (textures.exists(key)) return
  const { size, coreStop, haloStop } = GLOW
  const texture = textures.createCanvas(key, size, size)
  if (!texture) throw new Error('Could not create vehicle light texture')
  const ctx = texture.context
  const center = size / RADIUS_TO_DIAMETER
  const glow = ctx.createRadialGradient(center, center, 0, center, center, center)
  const tint = `#${color.toString(RGB_HEX.radix).padStart(RGB_HEX.digits, '0')}`
  glow.addColorStop(0, tint)
  glow.addColorStop(coreStop, `${tint}e8`)
  glow.addColorStop(haloStop, `${tint}73`)
  glow.addColorStop(1, `${tint}00`)
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, size, size)
  texture.refresh()
}

export function prepareVehicleLightTextures(textures: GlowTextures): void {
  stageGlow(textures, FRONT)
  stageGlow(textures, REAR)
}

const FIXTURES_PER_VEHICLE = 4

export class VehicleLightRenderer extends VehicleEffectSprites {
  constructor(scene: Phaser.Scene, blend: number) {
    super(scene, blend)
    prepareVehicleLightTextures(scene.textures)
  }

  reserveVehicles(count: number): void {
    this.reserve(count * FIXTURES_PER_VEHICLE, FRONT.key)
  }

  private readonly drawFixture: DrawFixture = (x, y, style) => {
    const diameter = style.radius * RADIUS_TO_DIAMETER * GLOW.scale
    this.take(style.key, WORLD_RENDER_DEPTH.nightLight)
      .setPosition(x, y).setDisplaySize(diameter, diameter).setAlpha(style.alpha)
  }

  render(lights: readonly VehicleLightTransform[]): void {
    drawVehicleFixtures(lights, this.drawFixture)
    this.endFrame()
  }
}
