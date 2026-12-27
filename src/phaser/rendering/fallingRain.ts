import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import { createRainRandom } from '@/presentation/raceWeather'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const RAIN_TEXTURE = 'trackforge-weather-rain-v3'
const DAY_RAIN_TEXTURE = 'trackforge-weather-rain-day-v1'
const SNOW_TEXTURE = 'trackforge-weather-snow-v1'

const DAY_RAIN = {
  visibility: 1.19, density: 1.24, windRatio: .29, rotation: -16,
  height: 44, halfWidth: 1.5, tail: 'rgba(165,205,240,.25)', peak: 'rgba(225,240,255,.95)',
} as const
const NIGHT_RAIN = {
  height: 37, halfWidth: 1.05, tail: 'rgba(165,205,240,.20)', peak: 'rgba(210,232,250,.69)',
} as const
const RAIN_STREAK = { width: 5, midpoint: 2.5, broadAt: .83, tailAt: .35, peakAt: .88 } as const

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

export const SNOW_LAYERS: Readonly<Record<GraphicsQuality, readonly RainLayerProfile[]>> = {
  high: [{ rate: 210, maxAlive: 640, speed: 155, scale: .31, opacity: .48 },
    { rate: 120, maxAlive: 480, speed: 235, scale: .56, opacity: .62 }],
  medium: [{ rate: 150, maxAlive: 440, speed: 195, scale: .46, opacity: .55 }],
  low: [{ rate: 70, maxAlive: 170, speed: 210, scale: .40, opacity: .52 }],
}

interface PrecipitationProfile {
  readonly layers: Readonly<Record<GraphicsQuality, readonly RainLayerProfile[]>>
  readonly texture: (scene: Phaser.Scene) => string
  readonly windRatio: number
  readonly rotation: number
  readonly gust: number
}

const PRECIPITATION: Readonly<Record<'rain' | 'day-rain' | 'snow', PrecipitationProfile>> = {
  rain: { layers: RAIN_LAYERS, texture: rainTexture, windRatio: .36, rotation: -20, gust: 0 },
  'day-rain': { layers: RAIN_LAYERS, texture: scene => rainTexture(scene, true), windRatio: DAY_RAIN.windRatio, rotation: DAY_RAIN.rotation, gust: 0 },
  snow: { layers: SNOW_LAYERS, texture: snowTexture, windRatio: .80, rotation: 0, gust: .23 },
}

function snowTexture(scene: Phaser.Scene): string {
  if (scene.textures.exists(SNOW_TEXTURE)) return SNOW_TEXTURE
  const texture = scene.textures.createCanvas(SNOW_TEXTURE, 12, 12)
  if (!texture) throw new Error('Could not create weather snow texture')
  const context = texture.context
  const gradient = context.createRadialGradient(6, 6, 0, 6, 6, 5.8)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(.55, 'rgba(239,249,255,.90)')
  gradient.addColorStop(1, 'rgba(209,233,255,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 12, 12)
  texture.refresh()
  return SNOW_TEXTURE
}

function rainTexture(scene: Phaser.Scene, daytime = false): string {
  const key = daytime ? DAY_RAIN_TEXTURE : RAIN_TEXTURE
  const { height, halfWidth, tail, peak } = daytime ? DAY_RAIN : NIGHT_RAIN
  if (scene.textures.exists(key)) return key
  const texture = scene.textures.createCanvas(key, RAIN_STREAK.width, height)
  if (!texture) throw new Error('Could not create weather rain texture')
  const context = texture.context
  const gradient = context.createLinearGradient(0, 0, 0, height)
  gradient.addColorStop(0, 'rgba(165,205,240,0)')
  gradient.addColorStop(RAIN_STREAK.tailAt, tail)
  gradient.addColorStop(RAIN_STREAK.peakAt, peak)
  gradient.addColorStop(1, 'rgba(225,240,255,0)')
  context.fillStyle = gradient
  context.beginPath()
  context.moveTo(RAIN_STREAK.midpoint, 0)
  context.lineTo(RAIN_STREAK.midpoint + halfWidth, height * RAIN_STREAK.broadAt)
  context.lineTo(RAIN_STREAK.midpoint, height)
  context.lineTo(RAIN_STREAK.midpoint - halfWidth, height * RAIN_STREAK.broadAt)
  context.fill()
  texture.refresh()
  return key
}

// Emit at the two incoming viewport edges instead of simulating a large
// invisible diagonal approach. The flux preserves the old per-area density.
const SNOW_MARGIN = 8
export function snowInflow(width: number, height: number, windRatio: number, overscan: number) {
  const top = width + 2 * SNOW_MARGIN
  const side = height * windRatio
  return { rateFactor: (top + side) / (width + overscan), topFraction: top / (top + side) }
}

class SnowViewport {
  width = 0
  height = 0
  contains(x: number, y: number): boolean {
    // Positive X/Y velocities: once a flake exits these edges it cannot return.
    return x > this.width / 2 + SNOW_MARGIN || y > this.height / 2 + SNOW_MARGIN
  }
}

interface RainLayer {
  readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter
  readonly profile: RainLayerProfile
  carry: number
  readonly random: () => number
  seeded: boolean
  readonly viewport: SnowViewport | undefined
  height: number
}

/** Native pooled emitters in camera-local logical pixels. Rotation and zoom
 * are counteracted on the emitter, not on individual particles. The scene
 * explicitly advances them so rain continues in countdown but pauses with the race. */
export class FallingPrecipitation {
  private readonly layers: readonly RainLayer[]
  private readonly style: PrecipitationProfile
  private readonly density: number
  private clock = 0

  constructor(scene: Phaser.Scene, private readonly intensity: number, quality: GraphicsQuality, night: boolean, kind: 'rain' | 'snow') {
    const daytime = !night && kind === 'rain'
    this.style = PRECIPITATION[daytime ? 'day-rain' : kind]
    this.density = kind === 'snow' ? 1 : daytime ? DAY_RAIN.density : 1.42
    const key = this.style.texture(scene)
    const visibility = daytime ? DAY_RAIN.visibility : 1
    this.layers = this.style.layers[quality].map((profile, index) => {
      // Each visual layer owns its sequence. Phaser's min/max emitter ops
      // otherwise consume Math.random(), which is also the production race RNG.
      const random = createRainRandom(0x9e3779b9 + index * 0x85ebca6b)
      const viewport = kind === 'snow' ? new SnowViewport() : undefined
      return {
        profile, carry: 0, random, seeded: false, viewport, height: 0,
        emitter: scene.add.particles(0, 0, key, {
          // CanvasTexture has a single __BASE frame. Explicit selection avoids
          // Phaser 4.2.1 getFrame() falling through to GetRandom on an empty frame list.
          frame: '__BASE',
          emitting: false, maxAliveParticles: profile.maxAlive, reserve: profile.maxAlive,
          radial: false, speedX: kind === 'rain' ? profile.speed * this.style.windRatio : () => profile.speed * (this.style.windRatio + this.style.gust * Math.sin(this.clock * 1.4) + (random() - .5) * .28),
          speedY: () => profile.speed * (.85 + random() * .30),
          scale: () => profile.scale * (.70 + random() * .60),
          rotate: this.style.rotation, alpha: () => profile.opacity * visibility * (.48 + random() * .52),
          lifespan: 1200,
          ...(viewport ? { deathZone: { type: 'onEnter', source: viewport } } : {}),
        }).setDepth(WORLD_RENDER_DEPTH.nightLight + 1).setActive(false),
      }
    })
  }

  render(camera: Phaser.Cameras.Scene2D.Camera, ratio: number, rotation: number, deltaSeconds: number): void {
    const width = camera.width / ratio
    const height = camera.height / ratio
    if (!(width > 0 && height > 0)) return
    const delta = Math.max(0, Math.min(.1, deltaSeconds))
    this.clock += delta
    const overscan = height * (this.style.windRatio + this.style.gust + .03)
    const dimensions = { width, height, overscan }
    for (const layer of this.layers) {
      const { emitter, profile } = layer
      emitter.setPosition(camera.scrollX + camera.width / 2, camera.scrollY + camera.height / 2)
        .setRotation(-rotation).setScale(ratio / Math.max(.001, camera.zoom))
      if (layer.viewport) { layer.viewport.width = width; layer.viewport.height = height }
      if (layer.height !== height) {
        emitter.setParticleLifespan((height + 100) / (profile.speed * .85) * 1000)
        layer.height = height
      }
      this.seedLayer(layer, width, height)
      if (delta === 0) continue
      emitter.preUpdate(0, delta * 1000)
      const inflow = layer.viewport ? snowInflow(width, height, this.style.windRatio + this.style.gust * Math.sin(this.clock * 1.4), overscan) : undefined
      layer.carry += profile.rate * this.intensity * this.density * delta * (inflow?.rateFactor ?? 1)
      const births = Math.floor(layer.carry)
      layer.carry -= births
      this.emitInflow(layer, dimensions, births, inflow)
    }
  }

  private seedLayer(layer: RainLayer, width: number, height: number): void {
    if (layer.seeded) return
    const { emitter, profile } = layer
    const count = Math.min(profile.maxAlive, Math.round(profile.rate * height / profile.speed * this.intensity * this.density))
    for (let i = 0; i < count; i++) {
      emitter.emitParticleAt((layer.random() - .5) * width, (layer.random() - .5) * height, 1)
    }
    layer.seeded = true
  }

  private emitInflow(layer: RainLayer, { width, height, overscan }: { width: number; height: number; overscan: number }, births: number, inflow: ReturnType<typeof snowInflow> | undefined): void {
    const { emitter } = layer
    for (let i = 0; i < births; i++) {
      if (!inflow) emitter.emitParticleAt(-width / 2 - overscan + layer.random() * (width + overscan), -height / 2 - 35, 1)
      else if (layer.random() < inflow.topFraction) emitter.emitParticleAt((layer.random() - .5) * (width + 2 * SNOW_MARGIN), -height / 2 - SNOW_MARGIN, 1)
      else emitter.emitParticleAt(-width / 2 - SNOW_MARGIN, (layer.random() - .5) * height, 1)
    }
  }

  destroy(): void {
    for (const layer of this.layers) layer.emitter.destroy()
  }
}

/** Compatibility entry point for the existing rain fixtures. */
export class FallingRain extends FallingPrecipitation {
  constructor(scene: Phaser.Scene, intensity: number, quality: GraphicsQuality, night: boolean) {
    super(scene, intensity, quality, night, 'rain')
  }
}
