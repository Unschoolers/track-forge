import type Phaser from 'phaser'
import type { RaceEffectsState, RaceParticle } from '@/domain/race/effects'
import { raceParticleStyle, type ParticleShape } from '@/phaser/rendering/raceParticleStyle'
import type { NearbySmokeBirth } from './nearbyTireEffects'
import type { PlayerTireColors } from './playerTireColors'
import { CLOUD_TEXTURE_SIZE, cloudTexturePixels, cloudExpansion, cloudOpacity, cloudMotion } from './cloudParticleArt'

/** Feed each live emission to Phaser once, including emissions from skipped simulation ticks. */
export class ParticleEmissionCursor {
  private seen = new Set<number>()

  update(effects: RaceEffectsState): readonly RaceParticle[] {
    const next = new Set<number>()
    const births: RaceParticle[] = []
    for (const particle of effects.particles) {
      const id = particle.emissionId
      if (id === undefined) continue
      next.add(id)
      if (!this.seen.has(id)) births.push(particle)
    }
    this.seen = next
    return births
  }
}

interface Appearance {
  readonly scale: number
  readonly alpha: number
  readonly age: number
  readonly growth: number
  readonly angle: number
  readonly cloud: boolean
  readonly spin: number
}

const BUDGETS = { puff: 116, debris: 20, wind: 20, droplet: 12, ripple: 4, spark: 8 } as const
const REMOTE_FILL_LIMIT = .75
const MILLISECONDS_PER_SECOND = 1000
const SHAPES = ['puff', 'debris', 'wind', 'droplet', 'ripple', 'spark'] as const

function paintSurfaceParticle(ctx: CanvasRenderingContext2D, shape: 'droplet' | 'ripple' | 'spark'): void {
  if (shape === 'ripple') {
    const ring = ctx.createRadialGradient(8, 8, 0, 8, 8, 8)
    ring.addColorStop(0, 'rgba(255,255,255,0)')
    ring.addColorStop(.65, 'rgba(255,255,255,0)')
    ring.addColorStop(.82, 'rgba(255,255,255,.9)')
    ring.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = ring
    ctx.fillRect(0, 0, 16, 16)
    return
  }
  if (shape === 'droplet') {
    const highlight = ctx.createLinearGradient(0, 3, 0, 13)
    highlight.addColorStop(0, '#ffffff')
    highlight.addColorStop(.4, '#c6dce6')
    highlight.addColorStop(1, 'rgba(160,190,210,.3)')
    ctx.fillStyle = highlight
    ctx.beginPath()
    ctx.ellipse(9, 8, 6, 3.5, 0, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  const glow = ctx.createRadialGradient(9, 8, 0, 9, 8, 7)
  glow.addColorStop(0, '#ffffff')
  glow.addColorStop(.3, 'rgba(255,255,255,.8)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 16, 16)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(3, 7, 10, 2)
}

export function particleTexture(scene: Phaser.Scene, shape: ParticleShape): string {
  const key = `trackforge-particle-${shape === 'puff' ? 'cloud-v1' : shape}`
  if (scene.textures.exists(key)) return key
  const size = shape === 'puff' ? CLOUD_TEXTURE_SIZE : 16
  const texture = scene.textures.createCanvas(key, shape === 'wind' ? 64 : size, size)
  if (!texture) throw new Error(`Could not create race particle texture: ${shape}`)
  const ctx = texture.context
  if (shape === 'puff') {
    const pixels = ctx.createImageData(size, size)
    pixels.data.set(cloudTexturePixels())
    ctx.putImageData(pixels, 0, 0)
  } else if (shape === 'wind') {
    const gradient = ctx.createLinearGradient(0, 8, 64, 8)
    gradient.addColorStop(0, 'rgba(255,255,255,0)')
    gradient.addColorStop(0.65, '#ffffff')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 4, 64, 8)
  } else if (shape === 'droplet' || shape === 'ripple' || shape === 'spark') {
    paintSurfaceParticle(ctx, shape)
  } else {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.moveTo(1, 9); ctx.lineTo(6, 5); ctx.lineTo(15, 7); ctx.lineTo(10, 11)
    ctx.closePath(); ctx.fill()
  }
  texture.refresh()
  return key
}

/** Phaser owns pooled motion, fading and expiry. Both height layers share at most 180 live particles. */
export class NativeRaceParticles {
  private readonly emitters = new Map<ParticleShape, Phaser.GameObjects.Particles.ParticleEmitter>()
  private readonly upperEmitters = new Map<ParticleShape, Phaser.GameObjects.Particles.ParticleEmitter>()
  private readonly cursor = new ParticleEmissionCursor()
  private readonly appearance = new WeakMap<Phaser.GameObjects.Particles.Particle, Appearance>()
  private pending: Appearance = { scale: 1, alpha: 1, age: 0, growth: 0, angle: 0, cloud: false, spin: 0 }
  private elapsed: number | undefined
  private lastEffects: RaceEffectsState | undefined

  constructor(private readonly scene: Phaser.Scene, depth: number, private readonly desert = false, private readonly low = false, private readonly upperDepth = depth) {
    for (const shape of SHAPES) this.emitters.set(shape, this.createEmitter(shape, depth))
  }

  private budget(shape: ParticleShape): number {
    return this.low ? Math.floor(BUDGETS[shape] / 2) : BUDGETS[shape]
  }

  private createEmitter(shape: ParticleShape, depth: number): Phaser.GameObjects.Particles.ParticleEmitter {
    return this.scene.add.particles(0, 0, particleTexture(this.scene, shape), {
        // Phaser's hard maxParticles counts dead pooled entries and blocks reuse at the cap.
        // Limit live particles instead; emitParticle reuses dead entries before allocating.
        emitting: false, maxAliveParticles: this.budget(shape), speed: 0,
        scale: {
          onEmit: particle => {
            if (particle) this.appearance.set(particle, this.pending)
            return this.scaleAt(this.pending, 0)
          },
          onUpdate: (particle, _key, t, value) => {
            const item = this.appearance.get(particle)
            return item ? this.scaleAt(item, t) : value
          },
        },
        alpha: {
          onEmit: () => this.alphaAt(this.pending, 0),
          onUpdate: (particle, _key, t, value) => {
            const item = this.appearance.get(particle)
            return item ? this.alphaAt(item, t) : value
          },
        },
        rotate: {
          onEmit: () => this.pending.angle + this.pending.spin * this.pending.age,
          onUpdate: (particle, _key, t, value) => {
            const item = this.appearance.get(particle)
            return item ? item.angle + item.spin * this.ageAt(item, t) : value
          },
        },
      }).setDepth(depth).setActive(false)
  }

  private ageAt(item: Appearance, t: number): number {
    return Math.max(0, Math.min(1, item.age + (1 - item.age) * t))
  }

  private scaleAt(item: Appearance, t: number): number {
    const age = this.ageAt(item, t)
    return item.scale * (1 + item.growth * (item.cloud ? cloudExpansion(age) : age))
  }

  private alphaAt(item: Appearance, t: number): number {
    return item.alpha * (item.cloud ? cloudOpacity(this.ageAt(item, t)) : 1 - t)
  }

  private advancePool(pool: ReadonlyMap<ParticleShape, Phaser.GameObjects.Particles.ParticleEmitter>, deltaMilliseconds: number): void {
    for (const emitter of pool.values()) {
      if (emitter.getAliveParticleCount() > 0) emitter.preUpdate(0, deltaMilliseconds)
    }
  }

  render(effects: RaceEffectsState, elapsed: number, colors?: PlayerTireColors): void {
    // Follow the fractional race clock: motion is continuous at high refresh
    // while emissions remain authoritative and pauses never use wall time.
    if (this.elapsed !== undefined && elapsed > this.elapsed) {
      const deltaMilliseconds = (elapsed - this.elapsed) * MILLISECONDS_PER_SECOND
      this.advancePool(this.emitters, deltaMilliseconds)
      this.advancePool(this.upperEmitters, deltaMilliseconds)
    }
    this.elapsed = elapsed
    // Interpolated display frames share the same immutable effects descriptor.
    if (effects === this.lastEffects) return
    this.lastEffects = effects
    for (const item of this.cursor.update(effects)) this.emitBirth(item, colors)
  }

  renderNearbySmoke(births: readonly NearbySmokeBirth[]): void {
    for (const { particle, colors } of births) this.emitBirth(particle, colors, REMOTE_FILL_LIMIT)
  }

  private emitBirth(item: RaceParticle, colors: PlayerTireColors | undefined, capacity = 1): void {
    if (this.low && item.kind !== 'water-ripple' && (item.emissionId ?? 0) % 2 !== 0) return
    const style = raceParticleStyle(item, this.desert, colors)
    const lower = this.emitters.get(style.shape)
    if (!lower) throw new Error(`Missing particle emitter: ${style.shape}`)
    let upper = this.upperEmitters.get(style.shape)
    // Both height layers share the original live budget for this shape.
    if (lower.getAliveParticleCount() + (upper?.getAliveParticleCount() ?? 0) >= this.budget(style.shape) * capacity) return
    if (item.raised && !upper) {
      upper = this.createEmitter(style.shape, this.upperDepth)
      this.upperEmitters.set(style.shape, upper)
    }
    const emitter = item.raised && upper ? upper : lower
    this.emitStyledParticle(item, style, emitter)
  }

  private emitStyledParticle(item: RaceParticle, style: ReturnType<typeof raceParticleStyle>,
    emitter: Phaser.GameObjects.Particles.ParticleEmitter): void {
    const cloud = !this.low && style.shape === 'puff' &&
      (item.kind === 'tire-smoke' || item.kind === 'dirt' || item.kind === 'grass' || item.kind === 'landing-dust' || item.kind === 'ice' || item.kind === 'exhaust')
    const motion = cloud ? cloudMotion(item.emissionId ?? 0) : { angle: style.angle, spin: 0, driftX: 0, driftY: 0 }
    const lifetime = item.maxLife * (cloud ? (item.kind === 'tire-smoke' ? 1.65 : 1.3) : 1)
    const age = (item.maxLife - item.life) / lifetime
    this.pending = {
      scale: style.size / (style.shape === 'puff' ? CLOUD_TEXTURE_SIZE / 2 : 8) * (style.shape === 'wind' ? 1.6 : 1),
      alpha: cloud ? style.opacity : item.life / item.maxLife * style.opacity,
      age,
      growth: cloud ? style.growth + 1.1 : style.growth,
      angle: motion.angle,
      cloud,
      spin: motion.spin,
    }
    emitter.setParticleLifespan(lifetime * (1 - age) * MILLISECONDS_PER_SECOND)
    emitter.setParticleTint(style.color)
    const particle = emitter.emitParticleAt(item.x, item.y, 1)
    if (particle) {
      particle.velocityX = item.vx * (cloud ? .65 : 1) + motion.driftX
      particle.velocityY = item.vy * (cloud ? .65 : 1) + motion.driftY
    }
  }

  destroy(): void {
    for (const pool of [this.emitters, this.upperEmitters]) {
      for (const emitter of pool.values()) emitter.destroy()
      pool.clear()
    }
  }
}
