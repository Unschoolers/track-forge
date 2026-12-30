import type { ZoneFeature, ZoneItem } from '@/presentation/environments/zoneItem'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'

// Only the body can cover a car. Lighting and shadows stay on the ground.
const TALL_PROPS = {
  'grass-shrub': false, 'grass-wildflowers': false, 'grass-boulder': true, 'grass-log': false,
  'city-trash-bin': false, 'city-bus-stop': true, 'city-house': true, 'city-building': true,
  'desert-cactus': true, 'desert-boulder': true, 'desert-rock-cluster': false, 'desert-rock-spire': true,
  'kids-blocks': true, 'kids-teddy': true, 'kids-crayons': false, 'kids-book': false,
  'kids-dinosaur': true, 'kids-top': true,
} satisfies Record<SceneryPropKind, boolean>

export function isTallProp(kind: SceneryPropKind): boolean {
  return TALL_PROPS[kind]
}

// The race can split cached stamps without changing the shared editor/flyover art.
const TALL_FEATURES = {
  tree: true, pine: true, birch: true, 'fruit-tree': true, boulder: true, outcrop: true,
  cottage: true, farmstead: true, market: true, cow: true, 'hay-bale': true, hedgerow: true,
  shrub: false, flowers: false, log: false, stones: false, reeds: false, lilies: false, crowd: true,
  'old-town-block': true, 'downtown-block': true, 'freight-block': true,
  'city-bench': false, 'city-festival': true, 'city-marina': false,
  mesa: true, palm: true, casino: true, roadhouse: true, frontier: true, hangar: true, paddock: true,
  'wash-station': true, 'blanket-fort': true, 'brick-tower': true, 'art-pad': false,
  'toy-depot': true, 'bed-frame': true, 'toy-stand': true,
  'kids-bricks': true, 'kids-yarn': true, 'kids-pillow': true, 'kids-sock': false,
  'kids-blocks': TALL_PROPS['kids-blocks'], 'kids-teddy': TALL_PROPS['kids-teddy'],
  'kids-dinosaur': TALL_PROPS['kids-dinosaur'], 'kids-top': TALL_PROPS['kids-top'],
  'kids-crayons': TALL_PROPS['kids-crayons'], 'kids-book': TALL_PROPS['kids-book'],
} satisfies Record<ZoneFeature, boolean>

export function isTallZoneItem(item: ZoneItem): boolean {
  return TALL_FEATURES[item.feature]
}

export function zoneLayerDepth(item: ZoneItem): number {
  return isTallZoneItem(item) ? WORLD_RENDER_DEPTH.tallScenery : WORLD_RENDER_DEPTH.environmentScenery
}
