import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { PuddleContact, type WetWheel } from '@/presentation/stormPuddles'
import { createRainRandom } from '@/presentation/raceWeather'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const TEXTURE = 'trackforge-puddle-spray-v1'
export const SPRAY_PROFILES = {
  high: { maxAlive: 112, interval: .10, burst: 5, trail: 2 },
  medium: { maxAlive: 48, interval: .15, burst: 3, trail: 1 },
} as const

function sprayTexture(scene: Phaser.Scene): string {
  if (scene.textures.exists(TEXTURE)) return TEXTURE
  const texture = scene.textures.createCanvas(TEXTURE, 24, 16)
  if (!texture) throw new Error('Could not create puddle spray texture')
  const ctx = texture.context
  const gradient = ctx.createRadialGradient(13, 7, 1, 12, 8, 11)
  gradient.addColorStop(0, 'rgba(245,252,255,1)')
  gradient.addColorStop(.4, 'rgba(210,237,248,.92)')
  gradient.addColorStop(.75, 'rgba(174,212,232,.55)')
  gradient.addColorStop(1, 'rgba(174,212,232,0)')
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.ellipse(12, 8, 11, 6, 0, 0, Math.PI * 2)
  ctx.fill()
  texture.refresh()
  return TEXTURE
}

interface WheelState {
  wet: number
  carry: number
}

/** World-space native emitter: one pooled spray layer for all cars, independent
 * of camera transform, simulation RNG and domain effects. */
export class PuddleSpray {
  private readonly contact: PuddleContact
  private readonly emitter: Phaser.GameObjects.Particles.ParticleEmitter
  private readonly profile: typeof SPRAY_PROFILES[keyof typeof SPRAY_PROFILES]
  private readonly random = createRainRandom(0x6147c8af)
  private readonly states = new Map<string, WheelState>()
  private readonly appearance = new WeakMap<Phaser.GameObjects.Particles.Particle, { size: number; opacity: number }>()
  private size = .6
  private opacity = .7
  private angle = 0

  constructor(scene: Phaser.Scene, geometry: TrackGeometry, quality: Exclude<GraphicsQuality, 'low'>, private readonly night: boolean) {
    this.contact = new PuddleContact(geometry)
    this.profile = SPRAY_PROFILES[quality]
    this.emitter = scene.add.particles(0, 0, sprayTexture(scene), {
      frame: '__BASE', emitting: false, radial: false,
      maxAliveParticles: this.profile.maxAlive, reserve: this.profile.maxAlive,
      speedX: 0, speedY: 0, lifespan: 330,
      scale: {
        onEmit: particle => {
          if (particle) this.appearance.set(particle, { size: this.size, opacity: this.opacity })
          return this.size
        },
        onUpdate: (particle, _key, t, value) => (this.appearance.get(particle)?.size ?? value) * (1 - t * .75),
      },
      alpha: { onEmit: () => this.opacity, onUpdate: (particle, _key, t, value) => (this.appearance.get(particle)?.opacity ?? value) * (1 - t) },
      rotate: () => this.angle,
    }).setDepth(WORLD_RENDER_DEPTH.lowerRaceEffect + .02).setActive(false)
  }

  render(vehicles: readonly RaceVehicle[], deltaSeconds: number): void {
    const dt = Math.max(0, Math.min(.1, deltaSeconds))
    if (dt === 0) return
    this.emitter.preUpdate(0, dt * 1000)
    // Give the local player first access to the bounded pool under four-car spray.
    for (const vehicle of vehicles) if (vehicle.player) this.renderVehicle(vehicle, dt)
    for (const vehicle of vehicles) if (!vehicle.player) this.renderVehicle(vehicle, dt)
  }

  private renderVehicle(vehicle: RaceVehicle, dt: number): void {
    let state = this.states.get(vehicle.id)
    if (!state) {
      state = { wet: 0, carry: 0 }
      this.states.set(vehicle.id, state)
    }
    const wheels = this.contact.wheels(vehicle)
    let wet = 0
    state.carry += dt
    const trail = state.carry >= this.profile.interval
    if (trail) state.carry %= this.profile.interval
    for (const wheel of wheels) {
      const bit = 1 << wheel.index
      wet |= bit
      const entering = (state.wet & bit) === 0
      if (entering || trail) this.emitWheel(vehicle, wheel, entering ? this.profile.burst : this.profile.trail)
    }
    state.wet = wet
  }

  private emitWheel(vehicle: RaceVehicle, wheel: WetWheel, count: number): void {
    const strength = Math.min(1, vehicle.speed / 240) * wheel.coverage
    const c = Math.cos(vehicle.angle), s = Math.sin(vehicle.angle)
    for (let i = 0; i < count; i++) {
      if (this.emitter.getAliveParticleCount() >= this.profile.maxAlive) break
      const side = wheel.side * (25 + strength * 110) * (.65 + this.random() * .65)
      const back = 15 + vehicle.speed * .19 + this.random() * 20
      const vx = -c * back - s * side, vy = -s * back + c * side
      this.size = (.27 + strength * .48) * (.7 + this.random() * .6)
      this.opacity = (.45 + strength * .45) * (this.night ? .8 : 1)
      this.angle = Math.atan2(vy, vx) * 180 / Math.PI
      this.emitter.setParticleLifespan(240 + strength * 190 + this.random() * 90)
      const drop = this.emitter.emitParticleAt(wheel.x, wheel.y, 1)
      if (drop) { drop.velocityX = vx; drop.velocityY = vy }
    }
  }

  destroy(): void {
    this.emitter.destroy()
    this.states.clear()
  }
}
