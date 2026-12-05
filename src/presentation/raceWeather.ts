import type { WeatherDefinition } from '@/domain/race/weather'
import type { Vector2 } from '@/domain/model'
import type { RoadRibbonSample } from '@/domain/track/trackGeometry'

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

export interface WetRoadPatch {
  readonly start: Vector2
  readonly end: Vector2
  readonly width: number
  readonly tone: 'cool' | 'warm'
}

/** Sparse, world-anchored glints on grounded asphalt; no reflection outside
 * the authored road and no overlay through bridge decks or jump ramps. */
export function wetRoadPatches(ribbon: readonly RoadRibbonSample[], limit = 512): readonly WetRoadPatch[] {
  if (limit < 1) return []
  const stride = Math.max(4, Math.ceil(ribbon.length / limit))
  const patches: WetRoadPatch[] = []
  for (let i = 0; i + 1 < ribbon.length; i += stride) {
    const a = ribbon[i]
    const b = ribbon[i + 1]
    if (!a || !b || a.surface !== 'street' || b.surface !== 'street' ||
        a.center.structure !== 'surface' || b.center.structure !== 'surface') continue
    const offset = ((i / stride) % 5 - 2) * .16
    const point = (sample: RoadRibbonSample): Vector2 => ({
      x: sample.center.x + (sample.right.x - sample.left.x) * offset,
      y: sample.center.y + (sample.right.y - sample.left.y) * offset,
    })
    const start = point(a)
    const end = point(b)
    const halfWidth = Math.hypot(a.right.x - a.left.x, a.right.y - a.left.y) / 2
    if (halfWidth <= 0 || Math.hypot(end.x - start.x, end.y - start.y) < .01) continue
    patches.push({ start, end, width: Math.min(8, halfWidth * .22), tone: (i / stride) % 4 === 0 ? 'warm' : 'cool' })
  }
  return patches
}
