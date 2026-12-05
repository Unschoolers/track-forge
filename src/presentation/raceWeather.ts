import type { WeatherDefinition } from '@/domain/race/weather'

/** Presentation clock only: no random numbers or effects enter the simulation. */
export function lightningIntensity(elapsed: number, weather: WeatherDefinition, reducedMotion: boolean): number {
  if (!weather.lightning || reducedMotion || !Number.isFinite(elapsed) || elapsed < 5) return 0
  const phase = (elapsed - 5) % 13
  // One soft, short pulse, never a sequence of strobe flashes.
  return phase < .36 ? Math.sin(Math.PI * phase / .36) : 0
}

/** Local, seeded presentation-only stream; never calls the simulation RNG. */
export function createRainRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
