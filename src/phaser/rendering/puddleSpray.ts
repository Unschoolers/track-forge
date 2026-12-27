import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { PuddleContact, SurfaceContact, type MaterialWheel } from '@/presentation/stormPuddles'
import { createRainRandom } from '@/presentation/raceWeather'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { particleTexture } from './nativeRaceParticles'
import { cloudExpansion, cloudOpacity } from './cloudParticleArt'
import type { Vector2 } from '@/domain/model'
import type { VehicleWeatherContact } from '@/domain/race/weather'

const TEXTURE = 'trackforge-puddle-spray-v2'
const SPRAY_MASK = { width: 24, height: 16, radius: 11, squash: .6, centerX: 12, centerY: 8 } as const
const WATER_SPRAY_SIZE = { min: .17, strength: .26 } as const
export const SPRAY_PROFILES = {
  high: { maxAlive: 112, interval: .10, burst: 5, trail: 2 },
  medium: { maxAlive: 48, interval: .15, burst: 3, trail: 1 },
} as const

export const SNOW_SPRAY_PROFILES = {
  high: { maxAlive: 144, interval: .15, burst: 8, trail: 2 },
  medium: { maxAlive: 64, interval: .20, burst: 5, trail: 1 },
} as const

type SprayMaterial = { readonly kind: Extract<VehicleWeatherContact, 'water'> } | { readonly kind: Extract<VehicleWeatherContact, 'snow'>; readonly coverage: (point: Vector2) => number }
interface SprayProfile { readonly maxAlive: number; readonly interval: number; readonly burst: number; readonly trail: number }

function sprayTexture(scene: Phaser.Scene): string {
  if (scene.textures.exists(TEXTURE)) return TEXTURE
  const { width, height, radius, squash, centerX, centerY } = SPRAY_MASK
  const texture = scene.textures.createCanvas(TEXTURE, width, height)
  if (!texture) throw new Error('Could not create puddle spray texture')
  const ctx = texture.context
  // Stretch the gradient itself, not its clipping path: the droplet feather
  // reaches zero at every edge instead of forming a hard petal silhouette.
  ctx.save()
  ctx.translate(centerX, centerY)
  ctx.scale(1, squash)
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
  gradient.addColorStop(0, 'rgba(229,246,255,.81)')
  gradient.addColorStop(.4, 'rgba(210,237,248,.57)')
  gradient.addColorStop(.75, 'rgba(174,212,232,.19)')
  gradient.addColorStop(1, 'rgba(174,212,232,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2)
  ctx.restore()
  texture.refresh()
  return TEXTURE
}

interface WheelState {
  touching: number
  carry: number
}

/** World-space native emitter: one pooled spray layer for all cars, independent
 * of camera transform, simulation RNG and domain effects. */
export class WheelMaterialSpray {
  private readonly contact: SurfaceContact
  private readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter
  private readonly profile: SprayProfile
  private readonly random = createRainRandom(0x6147c8af)
  private readonly states = new Map<string, WheelState>()
  private readonly appearance = new WeakMap<Phaser.GameObjects.Particles.Particle, { size: number; opacity: number }>()
  private size = .6
  private opacity = .7
  private angle = 0
  private clock = 0

  constructor(scene: Phaser.Scene, geometry: TrackGeometry, quality: Exclude<GraphicsQuality, 'low'>, private readonly night: boolean, private readonly material: SprayMaterial) {
    const snow = material.kind === 'snow'
    this.contact = snow ? new SurfaceContact(geometry, { coverage: material.coverage, acceptsSurface: () => true, threshold: .18 }) : new PuddleContact(geometry)
    this.profile = snow ? SNOW_SPRAY_PROFILES[quality] : SPRAY_PROFILES[quality]
    this.emitter = scene.add.particles(0, 0, snow ? particleTexture(scene, 'puff') : sprayTexture(scene), {
      frame: '__BASE', emitting: false, radial: false,
      maxAliveParticles: this.profile.maxAlive, reserve: this.profile.maxAlive,
      speedX: 0, speedY: 0, lifespan: 330,
      scale: {
        onEmit: particle => {
          if (particle) this.appearance.set(particle, { size: this.size, opacity: this.opacity })
          return this.size
        },
        onUpdate: (particle, _key, t, value) => (this.appearance.get(particle)?.size ?? value) * (snow ? 1 + .65 * cloudExpansion(t) : 1 - t * .75),
      },
      alpha: { onEmit: () => this.opacity, onUpdate: (particle, _key, t, value) => (this.appearance.get(particle)?.opacity ?? value) * (snow ? cloudOpacity(t) : 1 - t) },
      rotate: () => this.angle,
    }).setDepth(WORLD_RENDER_DEPTH.lowerVehicle - .1).setActive(false)
  }

  render(vehicles: readonly RaceVehicle[], deltaSeconds: number): void {
    const dt = Math.max(0, Math.min(.1, deltaSeconds))
    if (dt === 0) return
    this.clock += dt
    this.emitter.preUpdate(0, dt * 1000)
    // Give the local player first access to the bounded pool under four-car spray.
    for (const vehicle of vehicles) if (vehicle.player) this.renderVehicle(vehicle, dt)
    for (const vehicle of vehicles) if (!vehicle.player) this.renderVehicle(vehicle, dt)
  }

  private renderVehicle(vehicle: RaceVehicle, dt: number): void {
    let state = this.states.get(vehicle.id)
    if (!state) {
      state = { touching: 0, carry: 0 }
      this.states.set(vehicle.id, state)
    }
    const wheels = this.contact.wheels(vehicle)
    let touching = 0
    state.carry += dt
    const trail = state.carry >= this.profile.interval
    if (trail) state.carry %= this.profile.interval
    touching = this.emitTouchingWheels(vehicle, wheels, state.touching, trail)
    state.touching = touching
  }

  private emitTouchingWheels(
    vehicle: RaceVehicle,
    wheels: readonly MaterialWheel[],
    previousTouching: number,
    trail: boolean,
  ): number {
    let touching = 0
    for (const wheel of wheels) {
      const bit = 1 << wheel.index
      touching |= bit
      const entering = (previousTouching & bit) === 0
      if (entering || trail) this.emitWheel(vehicle, wheel, entering ? this.profile.burst : this.profile.trail)
    }
    return touching
  }

  private wheelEmission(vehicle: RaceVehicle, wheel: MaterialWheel, count: number) {
    const snow = this.material.kind === 'snow'
    const drift = snow ? Math.min(1, Math.abs(vehicle.slip) / 60) : 0
    const strength = Math.min(1, vehicle.speed / 240 + drift * .5) * wheel.coverage
    const births = snow ? Math.max(1, Math.round(count * (.3 + .7 * strength))) : count
    const c = Math.cos(vehicle.angle), s = Math.sin(vehicle.angle)
    const velocityScale = snow ? .52 : 1
    const wind = snow ? 16 + Math.sin(this.clock * 1.4) * 10 : 0
    const particleSize = snow ? .12 + strength * .20 + drift * .07 : WATER_SPRAY_SIZE.min + strength * WATER_SPRAY_SIZE.strength
    const opacity = (snow ? .30 + strength * .30 : .31 + strength * .35) * (this.night ? .8 : 1)
    const lifespan = snow ? 450 + strength * 350 : 240 + strength * 190
    const lifespanVariance = snow ? 150 : 90
    return { snow, drift, strength, births, c, s, velocityScale, wind, particleSize, opacity, lifespan, lifespanVariance }
  }

  private emitWheel(vehicle: RaceVehicle, wheel: MaterialWheel, count: number): void {
    const { snow, drift, strength, births, c, s, velocityScale, wind, particleSize, opacity, lifespan, lifespanVariance } = this.wheelEmission(vehicle, wheel, count)
    for (let i = 0; i < births; i++) {
      if (this.emitter.getAliveParticleCount() >= this.profile.maxAlive) break
      const side = wheel.side * (25 + strength * 110) * (1 + drift * .55) * (.65 + this.random() * .65)
      const back = 15 + vehicle.speed * .19 + this.random() * 20
      const vx = (-c * back - s * side) * velocityScale + wind
      const vy = (-s * back + c * side) * velocityScale
      this.size = particleSize * (.7 + this.random() * .6)
      this.opacity = opacity
      this.angle = snow ? this.random() * 360 : Math.atan2(vy, vx) * 180 / Math.PI
      this.emitter.setParticleLifespan(lifespan + this.random() * lifespanVariance)
      const drop = this.emitter.emitParticleAt(wheel.x, wheel.y, 1)
      if (drop) { drop.velocityX = vx; drop.velocityY = vy }
    }
  }

  destroy(): void {
    this.emitter.destroy()
    this.states.clear()
  }
}

/** Existing rain entry point for consumers and fixtures. */
export class PuddleSpray extends WheelMaterialSpray {
  constructor(scene: Phaser.Scene, geometry: TrackGeometry, quality: Exclude<GraphicsQuality, 'low'>, night: boolean) {
    super(scene, geometry, quality, night, { kind: 'water' })
  }
}
