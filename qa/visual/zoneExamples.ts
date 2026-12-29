import type { Vector2 } from '@/domain/geometry/vector2'
import { MAX_ZONE_DENSITY, type ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import type { ZoneFeature } from '@/presentation/environments/zoneItem'
import { zoneDefinition } from '@/presentation/environments/zones'

interface Swath {
  readonly radius: number
  readonly points: readonly Vector2[]
  readonly seed?: number
}

interface Example {
  readonly strokes: readonly Swath[]
  readonly additionalFeatures?: readonly ZoneFeature[]
}

const DEFAULT_SEED = 8
const EXAMPLES: Readonly<Record<ZoneKind, Example>> = {
  forest: { strokes: [{ radius: 84, points: [{ x: -475, y: -66 }, { x: -340, y: -56 }] }] },
  'dark-forest': { strokes: [{ radius: 100, points: [{ x: -452, y: 320 }, { x: -330, y: 342 }] }] },
  rocky: { strokes: [{ radius: 98, points: [{ x: 294, y: -59 }, { x: 357, y: -68 }] }] },
  wetlands: { strokes: [{ radius: 84, points: [{ x: -86, y: -66 }, { x: 166, y: -66 }] }], additionalFeatures: ['reeds'] },
  spectators: { strokes: [{ radius: 48, points: [{ x: 213, y: 252 }, { x: 361, y: 248 }] }] },
  'city-old-town': { strokes: [{ radius: 126, points: [{ x: -575, y: -46 }, { x: -335, y: 40 }] }] },
  'city-downtown': { strokes: [{ radius: 142, points: [{ x: -114, y: -470 }, { x: 247, y: -470 }] }] },
  'city-industrial': {
    strokes: [
      { radius: 146, points: [{ x: 622, y: -185 }, { x: 651, y: 53 }] },
      { radius: 16, points: [{ x: -330, y: 368 }, { x: 400, y: 368 }] },
    ],
    additionalFeatures: ['city-marina'],
  },
  'city-park': { strokes: [{ radius: 106, points: [{ x: -453, y: 325 }, { x: -324, y: 345 }] }] },
}
const FESTIVAL: Example = {
  strokes: [{ radius: 72, seed: 5, points: [{ x: -110, y: 279 }, { x: 370, y: 251 }] }],
  additionalFeatures: ['city-festival'],
}

/** Every brush must place its preview feature in its own zone on the imported course. */
export function zoneExamples(environment: TrackEnvironmentId, kinds: readonly ZoneKind[]) {
  return kinds.map(kind => {
    const example = environment === 'cityscape' && kind === 'spectators' ? FESTIVAL : EXAMPLES[kind]
    const required = [zoneDefinition(environment, kind).thumbnail, ...(example.additionalFeatures ?? [])]
    const strokes = example.strokes.map(({ radius, points, seed = DEFAULT_SEED }) =>
      ({ kind, radius, density: MAX_ZONE_DENSITY, seed, points: points.map(({ x, y }) => [x, y]) }))
    return { kind, required, strokes }
  })
}
