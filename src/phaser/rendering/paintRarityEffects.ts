import type Phaser from 'phaser'
import type { GraphicsQuality } from '@/application/ports/storage'
import type { CarId } from '@/domain/model'
import { PAINT_COLORS, paintRarity, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { MONSTER_TRUCK_SKIN_ID, type VehiclePreviewSkinId } from '@/domain/progression/vehicleSkinId'
import { cloudOpacity } from './cloudParticleArt'
import { particleTexture } from './nativeRaceParticles'
import { createRainRandom } from '@/presentation/raceWeather'
import { WORLD_RENDER_DEPTH } from './renderLayers'

export function paintEffectTier(car: CarId, paint: PaintChoice): 'neon' | 'glitter' | undefined {
  if (paint === 'factory') return undefined
  const rarity = paintRarity(car, paint)
  if (rarity === 'Super rare') return 'glitter'
  if (rarity === 'Rare') return 'neon'
  return undefined
}

const STAR_KEY = 'trackforge-paint-gold-star-v2'
// Source artwork faces +X; outlets sit in the side gaps between the tires.
const SMOKE_OUTLET = { longitudinal: -.04, lateral: .24, backSpeed: 18, sideSpeed: 14 } as const
const SMOKE_STYLE = { tint: 0x595b60, lifespan: 680, startScale: .12, endScale: .34, opacity: .85 } as const
const glowKey = (paint: PaintColor) => `trackforge-paint-neon-v1-${paint}`

function neonTexture(scene: Phaser.Scene, paint: PaintColor): string {
  const key = glowKey(paint)
  if (scene.textures.exists(key)) return key
  const texture = scene.textures.createCanvas(key, 64, 64)
  if (!texture) throw new Error('Could not create paint neon texture')
  const ctx = texture.context
  const color = PAINT_COLORS[paint].swatch
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 31)
  gradient.addColorStop(0, color)
  gradient.addColorStop(.44, `${color}f0`)
  gradient.addColorStop(.65, `${color}b0`)
  gradient.addColorStop(.82, `${color}40`)
  gradient.addColorStop(1, `${color}00`)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  texture.refresh()
  return key
}

function starTexture(scene: Phaser.Scene): string {
  if (scene.textures.exists(STAR_KEY)) return STAR_KEY
  const texture = scene.textures.createCanvas(STAR_KEY, 24, 24)
  if (!texture) throw new Error('Could not create gold star texture')
  const ctx = texture.context
  const glow = ctx.createRadialGradient(12, 12, 0, 12, 12, 11)
  glow.addColorStop(0, '#ffdc7899')
  glow.addColorStop(1, '#ffb42a00')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 24, 24)
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + i * Math.PI / 5
    const radius = i % 2 === 0 ? 9 : 3.5
    const x = 12 + Math.cos(angle) * radius, y = 12 + Math.sin(angle) * radius
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fillStyle = '#ffd15b'
  ctx.fill()
  // Dark contour preserves the silhouette over bright roads, snow and toys.
  ctx.strokeStyle = '#5a310f'
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.strokeStyle = '#fff1b7'
  ctx.lineWidth = .8
  ctx.stroke()
  texture.refresh()
  return STAR_KEY
}

export interface PaintEffectPose {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly width: number
  readonly height: number
  readonly rear: number
  readonly depth: number
}

/** Scene-owned cosmetic effects. Cached soft light sprites avoid a per-car
 * post-processing pass; native world-space cosmetic particles share a live budget across height layers. */
export class PaintRarityEffects {
  private readonly glows: Phaser.GameObjects.Image[] = []
  private readonly particles = new Map<string, Phaser.GameObjects.Particles.ParticleEmitter>()
  private nextSmokeSide = -1
  private readonly random = createRainRandom(0x75ab3241)
  private used = 0
  private carry = 0
  private emit = false
  private starScaleMultiplier = 1
  private readonly budget: number

  constructor(private readonly scene: Phaser.Scene, quality: GraphicsQuality, private readonly night: boolean, reducedMotion: boolean, nativeParticles: boolean) {
    this.budget = reducedMotion || !nativeParticles ? 0 : quality === 'high' ? 32 : quality === 'medium' ? 16 : 8
  }

  beginFrame(deltaSeconds: number, running: boolean): void {
    this.used = 0
    const dt = Math.max(0, Math.min(.1, deltaSeconds))
    for (const emitter of this.particles.values()) if (dt > 0) emitter.preUpdate(0, dt * 1000)
    this.carry += running ? dt : 0
    const interval = this.budget === 32 ? .075 : this.budget === 16 ? .12 : .20
    this.emit = this.budget > 0 && running && dt > 0 && this.carry >= interval
    if (this.emit) this.carry %= interval
  }

  draw(car: CarId, paint: PaintChoice, pose: PaintEffectPose, { moving, neonColor, alpha = 1 }: {
    moving: boolean
    neonColor?: PaintColor | undefined
    alpha?: number | undefined
  }): void {
    const tier = paintEffectTier(car, paint)
    if (!tier || paint === 'factory') return
    const key = neonTexture(this.scene, neonColor ?? paint)
    let glow = this.glows[this.used++]
    if (!glow) {
      glow = this.scene.add.image(pose.x, pose.y, key)
      this.glows.push(glow)
    }
    if (glow.texture.key !== key) glow.setTexture(key)
    // Both bridge layers place the light above contact shadows, below every body.
    const depth = pose.depth - .15
    if (glow.depth !== depth) glow.setDepth(depth)
    glow.setPosition(pose.x, pose.y).setRotation(pose.angle)
      .setDisplaySize(pose.width * 1.55, pose.height * 2.05)
      .setAlpha((this.night ? .93 : .68) * alpha).setVisible(true)
    if (tier === 'glitter' && moving && this.emit) this.emitStar(pose)
  }

  /** Each skin selects its cosmetic trail without affecting the simulation. */
  drawLegendarySkin(pose: PaintEffectPose, moving: boolean, skin: VehiclePreviewSkinId): void {
    if (!moving || !this.emit) return
    if (skin === MONSTER_TRUCK_SKIN_ID) this.emitSmoke(pose)
    else this.emitStar(pose, true)
  }

  private availableParticles(): number {
    let alive = 0
    for (const pool of this.particles.values()) alive += pool.getAliveParticleCount()
    return Math.max(0, this.budget - alive)
  }

  private emitSmoke(pose: PaintEffectPose): void {
    const count = Math.min(this.availableParticles(), this.budget >= 16 ? 2 : 1)
    if (count === 0) return
    const emitter = this.smokeEmitter(pose.depth === WORLD_RENDER_DEPTH.upperVehicle)
    for (let i = 0; i < count; i++) {
      this.emitSideSmoke(emitter, pose, this.nextSmokeSide)
      this.nextSmokeSide *= -1
    }
  }

  private smokeEmitter(upper: boolean): Phaser.GameObjects.Particles.ParticleEmitter {
    const key = upper ? 'upper-smoke' : 'lower-smoke'
    const existing = this.particles.get(key)
    if (existing) return existing
    const emitter = this.scene.add.particles(0, 0, particleTexture(this.scene, 'puff'), {
      frame: '__BASE', emitting: false, radial: false,
      maxAliveParticles: this.budget, reserve: this.budget,
      speedX: 0, speedY: 0, lifespan: SMOKE_STYLE.lifespan, tint: SMOKE_STYLE.tint,
      scale: { start: SMOKE_STYLE.startScale, end: SMOKE_STYLE.endScale, ease: 'Quad.Out' },
      alpha: { onEmit: () => SMOKE_STYLE.opacity * cloudOpacity(0), onUpdate: (_particle, _key, t) => SMOKE_STYLE.opacity * cloudOpacity(t) },
      rotate: () => this.random() * 360,
    }).setDepth((upper ? WORLD_RENDER_DEPTH.upperRaceEffect : WORLD_RENDER_DEPTH.lowerRaceEffect) + .03).setActive(false)
    this.particles.set(key, emitter)
    return emitter
  }

  private emitSideSmoke(emitter: Phaser.GameObjects.Particles.ParticleEmitter, pose: PaintEffectPose, side: number): void {
    const c = Math.cos(pose.angle), s = Math.sin(pose.angle)
    const x = pose.width * SMOKE_OUTLET.longitudinal
    const y = pose.height * SMOKE_OUTLET.lateral * side
    const smoke = emitter.emitParticleAt(pose.x + c * x - s * y, pose.y + s * x + c * y, 1)
    if (!smoke) return
    const lateral = side * SMOKE_OUTLET.sideSpeed
    smoke.velocityX = -c * SMOKE_OUTLET.backSpeed - s * lateral
    smoke.velocityY = -s * SMOKE_OUTLET.backSpeed + c * lateral
  }

  private emitStar(pose: PaintEffectPose, legendary = false): void {
    const upper = pose.depth === WORLD_RENDER_DEPTH.upperVehicle
    const key = upper ? 'upper-star' : 'lower-star'
    let emitter = this.particles.get(key)
    if (!emitter) {
      emitter = this.scene.add.particles(0, 0, starTexture(this.scene), {
        frame: '__BASE', emitting: false, radial: false,
        maxAliveParticles: this.budget, reserve: this.budget,
        speedX: 0, speedY: 0, lifespan: 520,
        scale: () => (.13 + this.random() * .10) * this.starScaleMultiplier,
        alpha: { onEmit: () => 1, onUpdate: (_particle, _key, t) => (1 - t) * (.78 + .22 * Math.cos(t * 12)) },
        rotate: () => this.random() * 360,
      }).setDepth((upper ? WORLD_RENDER_DEPTH.upperRaceEffect : WORLD_RENDER_DEPTH.lowerRaceEffect) + .03).setActive(false)
      this.particles.set(key, emitter)
    }
    // Share the budget across elevations; never grow pools with race duration.
    const count = Math.min(this.availableParticles(), legendary && this.budget >= 16 ? 2 : 1)
    // The emission callback reads this synchronously; existing particles retain their own scale.
    this.starScaleMultiplier = legendary ? Math.max(1, pose.height / 5) : 1
    for (let i = 0; i < count; i++) this.emitBehind(emitter, pose, count === 2 ? (i === 0 ? -.27 : .27) : undefined)
  }

  private emitBehind(emitter: Phaser.GameObjects.Particles.ParticleEmitter, pose: PaintEffectPose, lane?: number): void {
    const c = Math.cos(pose.angle), s = Math.sin(pose.angle)
    const side = (lane === undefined ? (this.random() - .5) * .75 : lane + (this.random() - .5) * .14) * pose.height
    const back = -pose.rear + 2 + this.random() * 3
    const star = emitter.emitParticleAt(pose.x - c * back - s * side, pose.y - s * back + c * side, 1)
    if (star) {
      const spread = (this.random() - .5) * 18
      star.velocityX = -c * 12 - s * spread
      star.velocityY = -s * 12 + c * spread
    }
  }

  endFrame(): void {
    for (let i = this.used; i < this.glows.length; i++) this.glows[i]?.setVisible(false)
  }

  destroy(): void {
    for (const glow of this.glows.splice(0)) glow.destroy()
    for (const emitter of this.particles.values()) emitter.destroy()
    this.particles.clear()
  }
}
