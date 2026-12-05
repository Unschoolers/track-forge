import type { WeatherDefinition } from '@/domain/race/weather'
import type { Vector2 } from '@/domain/model'

/** Presentation clock only: no random numbers or effects enter the simulation. */
export function lightningIntensity(elapsed: number, weather: WeatherDefinition, reducedMotion: boolean): number {
  if (!weather.lightning || reducedMotion || !Number.isFinite(elapsed) || elapsed < 5) return 0
  const phase = (elapsed - 5) % 13
  // One soft, short pulse, never a sequence of strobe flashes.
  return phase < .36 ? Math.sin(Math.PI * phase / .36) : 0
}

export function rainDrop(index: number, elapsed: number): Vector2 {
  const wrap = (value: number) => value - Math.floor(value)
  const y = wrap(index * .754877666 + elapsed * (.8 + (index % 5) * .12))
  return { x: wrap(index * .618033989 + elapsed * .19), y }
}
