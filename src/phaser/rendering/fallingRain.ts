import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import { createRainRandom } from '@/presentation/raceWeather'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const RAIN_TEXTURE = 'trackforge-weather-rain-v2'

export interface RainLayerProfile {
  readonly rate: number
  readonly maxAlive: number
  readonly speed: number
  readonly scale: number
  readonly opacity: number
}

export const RAIN_LAYERS: Readonly<Record<GraphicsQuality, readonly RainLayerProfile[]>> = {
  high: [{ rate: 220, maxAlive: 280, speed: 690, scale: .65, opacity: .40 },
    { rate: 125, maxAlive: 160, speed: 1060, scale: 1.1, opacity: .66 }],
  medium: [{ rate: 125, maxAlive: 160, speed: 780, scale: .8, opacity: .55 }],
  low: [{ rate: 55, maxAlive: 70, speed: 780, scale: .7, opacity: .5 }],
}

function rainTexture(scene: Phaser.Scene): string {
  if (scene.textures.exists(RAIN_TEXTURE)) return RAIN_TEXTURE
  const texture = scene.textures.createCanvas(RAIN_TEXTURE, 5, 36)
  if (!texture) throw new Error('Could not create weather rain texture')
  const context = texture.context
  const gradient = context.createLinearGradient(0, 0, 0, 36)
  gradient.addColorStop(0, 'rgba(165,205,240,0)')
  gradient.addColorStop(.35, 'rgba(165,205,240,.25)')
  gradient.addColorStop(.88, 'rgba(225,240,255,.95)')
  gradient.addColorStop(1, 'rgba(225,240,255,0)')
  context.fillStyle = gradient
  context.fillRect(1, 0, 3, 36)
  texture.refresh()
  return RAIN_TEXTURE
}

interface RainLayer {
  readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter
  readonly profile: RainLayerProfile
  carry: number
  readonly random: () => number
  seeded: boolean
}

/** Native pooled emitters in camera-local logical pixels. Rotation and zoom
 * are counteracted on the emitter, not on individual particles. The scene
 * explicitly advances them so rain continues in countdown but pauses with the race. */
export class FallingRain {
  private readonly layers: readonly RainLayer[]

  constructor(scene: Phaser.Scene, private readonly intensity: number, quality: GraphicsQuality, night: boolean) {
    const key = rainTexture(scene)
    this.layers = RAIN_LAYERS[quality].map((profile, index) => {
      // Each visual layer owns its sequence. Phaser's min/max emitter ops
      // otherwise consume Math.random(), which is also the production race RNG.
      const random = createRainRandom(0x9e3779b9 + index * 0x85ebca6b)
      return {
        profile, carry: 0, random, seeded: false,
        emitter: scene.add.particles(0, 0, key, {
          // CanvasTexture has a single __BASE frame. Explicit selection avoids
          // Phaser 4.2.1 getFrame() falling through to GetRandom on an empty frame list.
          frame: '__BASE',
          emitting: false, maxAliveParticles: profile.maxAlive, reserve: profile.maxAlive,
          radial: false, speedX: profile.speed * .19,
          speedY: () => profile.speed * (.85 + random() * .30),
          scale: () => profile.scale * (.70 + random() * .60),
          rotate: -11, alpha: () => profile.opacity * (night ? .84 : 1) * (.48 + random() * .52),
          lifespan: 1200,
        }).setDepth(WORLD_RENDER_DEPTH.nightLight + 1).setActive(false),
      }
    })
  }

  render(camera: Phaser.Cameras.Scene2D.Camera, ratio: number, rotation: number, deltaSeconds: number): void {
    const width = camera.width / ratio
    const height = camera.height / ratio
    if (!(width > 0 && height > 0)) return
    const delta = Math.max(0, Math.min(.1, deltaSeconds))
    for (const layer of this.layers) {
      const { emitter, profile } = layer
      emitter.setPosition(camera.scrollX + camera.width / 2, camera.scrollY + camera.height / 2)
        .setRotation(-rotation).setScale(ratio / Math.max(.001, camera.zoom))
      emitter.setParticleLifespan((height + 100) / (profile.speed * .85) * 1000)
      if (!layer.seeded) {
        const count = Math.min(profile.maxAlive, Math.round(profile.rate * height / profile.speed * this.intensity))
        for (let i = 0; i < count; i++) {
          emitter.emitParticleAt((layer.random() - .5) * width, (layer.random() - .5) * height, 1)
        }
        layer.seeded = true
      }
      if (delta === 0) continue
      emitter.preUpdate(0, delta * 1000)
      layer.carry += profile.rate * this.intensity * delta
      const births = Math.floor(layer.carry)
      layer.carry -= births
      for (let i = 0; i < births; i++) {
        emitter.emitParticleAt(-width / 2 - height * .22 + layer.random() * (width + height * .22), -height / 2 - 35, 1)
      }
    }
  }

  destroy(): void {
    for (const layer of this.layers) layer.emitter.destroy()
  }
}
