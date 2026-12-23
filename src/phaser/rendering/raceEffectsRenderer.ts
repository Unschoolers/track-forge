import type Phaser from 'phaser'
import type { RaceEffectsState, RaceParticle, SkidMark } from '@/domain/race/effects'
import { raceParticleStyle } from '@/phaser/rendering/raceParticleStyle'
import { tireStreakTint, type PlayerTireColors } from './playerTireColors'

export interface RaceEffectLayer {
  readonly nativeParticles?: boolean
  readonly desert?: boolean
  readonly raised?: boolean
  readonly tireColors?: PlayerTireColors | undefined
}

export function renderRaceEffects(
  graphics: Phaser.GameObjects.Graphics,
  effects: RaceEffectsState,
  { nativeParticles = false, desert = false, raised = false, tireColors }: RaceEffectLayer = {},
): void {
  for (const skid of effects.skids) if (Boolean(skid.raised) === raised) drawRaceSkid(graphics, skid, tireColors)
  if (nativeParticles) return
  for (const particle of effects.particles)
    if (Boolean(particle.raised) === raised) drawRaceParticle(graphics, particle, desert, tireColors)
}

const SKID_STYLE = {
  standard: { opacity: .52, widthScale: 1 },
  colored: { opacity: .92, widthScale: 1.25 },
} as const

export function drawRaceSkid(graphics: Phaser.GameObjects.Graphics, skid: SkidMark, tireColors?: PlayerTireColors): void {
  const tint = tireStreakTint(skid, tireColors)
  const style = tint === undefined ? SKID_STYLE.standard : SKID_STYLE.colored
  graphics.lineStyle(skid.width * style.widthScale, tint ?? 0x15191e, style.opacity * (skid.life / skid.maxLife))
  graphics.lineBetween(skid.start.x, skid.start.y, skid.end.x, skid.end.y)
}

export function drawRaceParticle(graphics: Phaser.GameObjects.Graphics, particle: RaceParticle, desert: boolean, tireColors?: PlayerTireColors): void {
  const style = raceParticleStyle(particle, desert, tireColors)
  const remaining = Math.max(0, particle.life / particle.maxLife)
  if (style.shape === 'wind') {
    const speed = Math.hypot(particle.vx, particle.vy)
    if (speed > 0) {
      const length = style.size * 8
      graphics.lineStyle(style.size * 0.75, style.color, remaining * style.opacity)
      graphics.lineBetween(particle.x, particle.y,
        particle.x - particle.vx / speed * length, particle.y - particle.vy / speed * length)
    }
    return
  }
  const radius = style.size * (1 + (1 - remaining) * style.growth)
  if (style.shape === 'ripple') {
    graphics.lineStyle(1.2, style.color, remaining * style.opacity)
    graphics.strokeCircle(particle.x, particle.y, radius)
  } else {
    graphics.fillStyle(style.color, remaining * style.opacity)
    graphics.fillCircle(particle.x, particle.y, radius)
  }
}
