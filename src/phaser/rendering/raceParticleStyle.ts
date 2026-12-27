import type { RaceParticle } from '@/domain/race/effects'
import { tireSmokeTint, type PlayerTireColors } from './playerTireColors'

export type ParticleShape = 'puff' | 'debris' | 'wind' | 'droplet' | 'ripple' | 'spark'

const NEUTRAL_SMOKE = { color: 0xb9c0c8, opacity: .52, growth: 1 } as const

function dirtStyle(item: RaceParticle, angle: number, desert: boolean, id: number) {
  return !desert && id % 5 === 0
    ? { shape: 'debris' as const, color: 0x96714c, opacity: 0.72, size: item.size * 0.62, angle, growth: 0 }
    : { shape: 'puff' as const, color: desert ? 0xd7bc86 : 0xb78553, opacity: 0.68, size: item.size, angle, growth: 0.8 }
}

function smokeStyle(item: RaceParticle, angle: number, colors?: PlayerTireColors) {
  const color = tireSmokeTint(item, colors)
  const puff = { shape: 'puff' as const, angle }
  // Let adjacent clouds blend into a dissipating plume instead of opaque stamps.
  if (color === undefined) return { ...puff, ...NEUTRAL_SMOKE, size: item.size }
  // A wider, softer plume makes consecutive colored puffs overlap at race zoom.
  return { ...puff, color, opacity: .84, size: item.size * 1.6, growth: 1.05 }
}

export function raceParticleStyle(item: RaceParticle, desert = false, colors?: PlayerTireColors) {
  const id = item.emissionId ?? 0
  const angle = Math.atan2(item.vy, item.vx) * 180 / Math.PI
  switch (item.kind) {
    case 'speed-line': return { shape: 'wind' as const, color: 0xe8f3ff, opacity: 0.72, size: item.size, angle, growth: 0 }
    case 'grass': return desert
      ? { shape: 'puff' as const, color: 0xd7bc86, opacity: 0.45, size: item.size, angle, growth: 0.8 }
      : { shape: 'debris' as const, color: 0x84a257, opacity: 0.65, size: item.size * 0.8, angle, growth: 0 }
    case 'dirt': return dirtStyle(item, angle, desert, id)
    case 'ice': return id % 4 === 3
      ? { shape: 'debris' as const, color: 0xf5fcff, opacity: .85, size: item.size * .65, angle, growth: -.35 }
      : { shape: 'puff' as const, color: 0xebfaff, opacity: .78, size: item.size, angle, growth: 1.1 }
    case 'water': return { shape: 'droplet' as const, color: 0xc5eaf2, opacity: .92, size: item.size * 2.2, angle, growth: -.55 }
    case 'water-ripple': return { shape: 'ripple' as const, color: 0xc5eaf2, opacity: .65, size: item.size, angle: 0, growth: 4 }
    case 'exhaust': return { shape: 'puff' as const, color: 0xd1d5df, opacity: .5, size: item.size, angle, growth: 1.5 }
    case 'spark': return { shape: 'spark' as const, color: id % 3 === 0 ? 0xffe6a0 : 0xff9c45, opacity: .96, size: item.size, angle, growth: -.55 }
    case 'tire-smoke': return smokeStyle(item, angle, colors)
    case 'jump-launch': return { shape: 'puff' as const, color: 0xd9e2ea, opacity: 0.55, size: item.size, angle, growth: 0.6 }
    case 'landing-dust': return { shape: 'puff' as const, color: 0xa6afb9, opacity: 0.45, size: item.size, angle, growth: 0.8 }
  }
}
