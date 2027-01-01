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
  // Separate rear patches exercise the smaller toys that yield their
  // roadside lots to the new landmark footprints.
  'kids-laundry': { strokes: [
    { radius: 108, points: [{ x: -560, y: -45 }, { x: -337, y: 15 }] },
    { radius: 120, points: [{ x: -800, y: -800 }] },
  ], additionalFeatures: ['kids-yarn'] },
  'kids-cozy': { strokes: [{ radius: 124, points: [{ x: -433, y: -448 }, { x: -165, y: -429 }] }] },
  'kids-bricks': { strokes: [
    { radius: 110, points: [{ x: 255, y: -65 }, { x: 384, y: -47 }] },
    { radius: 120, points: [{ x: 64, y: -800 }] },
  ], additionalFeatures: ['kids-blocks'] },
  'kids-crafts': { strokes: [
    { radius: 112, points: [{ x: 22, y: -455 }, { x: 325, y: -428 }] },
    { radius: 120, points: [{ x: -416, y: -800 }] },
  ], additionalFeatures: ['kids-book'] },
  'kids-toys': { strokes: [{ radius: 125, points: [{ x: 653, y: -228 }, { x: 684, y: 94 }] }], additionalFeatures: ['kids-top'] },
  'kids-bedtime': { strokes: [
    { radius: 98, points: [{ x: -522, y: 315 }, { x: -307, y: 335 }] },
    { radius: 62, points: [{ x: -560, y: 592 }] },
  ] },
  forest: { strokes: [{ radius: 84, points: [{ x: -475, y: -66 }, { x: -340, y: -56 }] }] },
  'dark-forest': { strokes: [{ radius: 100, points: [{ x: -452, y: 320 }, { x: -330, y: 342 }] }] },
  rocky: { strokes: [{ radius: 98, points: [{ x: 294, y: -59 }, { x: 357, y: -68 }] }] },
  wetlands: { strokes: [{ radius: 84, points: [{ x: -86, y: -66 }, { x: 166, y: -66 }] }], additionalFeatures: ['reeds'] },
  pasture: { strokes: [
    { radius: 132, seed: 73, points: [{ x: -210, y: -32 }, { x: -173, y: 267 }] },
    { radius: 114, seed: 73, points: [{ x: 494, y: 308 }, { x: 575, y: 340 }] },
  ], additionalFeatures: ['cow', 'hay-bale'] },
  orchard: { strokes: [{ radius: 124, points: [{ x: -476, y: -428 }, { x: -118, y: -383 }] }] },
  'small-town': { strokes: [
    { radius: 130, points: [{ x: 32, y: -377 }, { x: 400, y: -375 }] },
    { radius: 62, points: [{ x: -301, y: -479 }] },
  ], additionalFeatures: ['market'] },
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
  'desert-canyon': { strokes: [{ radius: 112, points: [{ x: -540, y: -64 }, { x: -342, y: -49 }] }] },
  'desert-oasis': { strokes: [{ radius: 96, points: [{ x: -55, y: -70 }, { x: 148, y: -69 }] }], additionalFeatures: ['reeds'] },
  'desert-route': { strokes: [{ radius: 110, points: [{ x: 585, y: -185 }, { x: 610, y: 48 }] }] },
  'desert-ghost': { strokes: [
    { radius: 100, points: [{ x: -620, y: 316 }, { x: -321, y: 331 }] },
  ] },
  'desert-strip': { strokes: [
    // The full-size resorts fit on the outside of the north bend.
    { radius: 72, points: [{ x: -635, y: -392 }, { x: -457, y: -428 }] },
    { radius: 60, points: [{ x: -238, y: 12 }, { x: -94, y: -3 }] },
    { radius: 64, points: [{ x: -164, y: 222 }, { x: 24, y: 212 }] },
  ] },
  'desert-area': { strokes: [{ radius: 110, points: [{ x: -104, y: -394 }, { x: 234, y: -392 }] }] },
}
const FESTIVAL: Example = {
  strokes: [{ radius: 72, seed: 5, points: [{ x: -110, y: 279 }, { x: 370, y: 251 }] }],
  additionalFeatures: ['city-festival'],
}

const TOY_FANS: Example = {
  strokes: [{ radius: 82, seed: 17, points: [{ x: -78, y: 214 }, { x: 441, y: 253 }] }],
}

const DESERT_SPECTATORS: Example = {
  strokes: [
    { radius: 68, points: [{ x: 171, y: 262 }, { x: 375, y: 250 }] },
    { radius: 55, points: [{ x: 535, y: 243 }, { x: 595, y: 287 }] },
  ],
  additionalFeatures: ['paddock'],
}

const SPECTATOR_EXAMPLES: Readonly<Record<TrackEnvironmentId, Example>> = {
  grass: EXAMPLES.spectators,
  cityscape: FESTIVAL,
  desert: DESERT_SPECTATORS,
  'kids-room': TOY_FANS,
}

/** Every brush must place its preview feature in its own zone on the imported course. */
export function zoneExamples(environment: TrackEnvironmentId, kinds: readonly ZoneKind[]) {
  return kinds.map(kind => {
    const example = kind === 'spectators' ? SPECTATOR_EXAMPLES[environment] : EXAMPLES[kind]
    const required = [zoneDefinition(environment, kind).thumbnail, ...(example.additionalFeatures ?? [])]
    const strokes = example.strokes.map(({ radius, points, seed = DEFAULT_SEED }) =>
      ({ kind, radius, density: MAX_ZONE_DENSITY, seed, points: points.map(({ x, y }) => [x, y]) }))
    return { kind, required, strokes }
  })
}
