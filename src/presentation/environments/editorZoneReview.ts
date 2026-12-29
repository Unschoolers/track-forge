import type { EditorState } from '@/domain/editor/editorState'
import type { Vector2 } from '@/domain/geometry/vector2'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import { type ZoneKind, ZONE_CELL_SIZE, ZONE_CELL_HALF_SIZE, type ZoneCell } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { MIN_FARM_DENSITY } from './meadow/farmsteadPlacement'
import { zoneDefinition } from './zones'
import { FEATURE_LAYOUTS } from './zones/layouts'
import { createReviewedZonePlacement, type ZoneItem, type ZoneRejection } from './zonePlacement'
import type { ZoneFeature } from './zoneItem'

type Reason = ZoneRejection['reason']
type Example = { count: number; readonly position: Vector2 }
interface KindStats {
  readonly label: string
  readonly landmark: ZoneFeature
  readonly firstCell: ZoneCell
  readonly failures: Map<Reason, Example>
  total: number
  placed: number
  site?: Vector2
}

export interface ZoneReview {
  readonly kind: ZoneKind
  readonly label: string
  readonly position: Vector2
  readonly total: number
  readonly placed: number
  readonly feature: string
  readonly reason?: Reason
  readonly tip?: string
}

const featureNames: Partial<Record<ZoneFeature, string>> = {
  'old-town-block': 'Homes', 'downtown-block': 'Towers', 'freight-block': 'Industrial lots',
  'city-bench': 'Park features', crowd: 'Crowds', 'toy-stand': 'Toy stands',
  'wash-station': 'Wash stations', 'blanket-fort': 'Forts', 'brick-tower': 'Brick towers',
  'art-pad': 'Art desks', 'toy-depot': 'Train depots', 'bed-frame': 'Beds',
  farmstead: 'Farms', tree: 'Trees', pine: 'Pines', outcrop: 'Outcrops', 'fruit-tree': 'Fruit trees',
  lilies: 'Lily pads', cottage: 'Homes and markets', casino: 'Resorts', mesa: 'Mesas', palm: 'Palms',
  roadhouse: 'Roadhouses', frontier: 'Frontier buildings', hangar: 'Hangars',
}

const advice: Record<Reason, string> = {
  density: 'No site passed the density check. Raise the density or paint a wider patch.',
  room: 'The barn and paddock need a wider field. Fill in the pasture around this spot.',
  road: 'The road needs more clearance here. Extend the zone away from the road.',
  distance: 'This spot is too far from the road. Paint a strip closer to the verge.',
  surface: 'This spot needs dry land. Move the patch inland or reshape the shoreline.',
  obstacle: 'A tree or prop blocks this spot. Move it or extend the painted area.',
  spacing: 'Another object needs this space. Extend the zone or clear room beside it.',
  site: 'The frontage needs room. Extend this patch along a straighter stretch of road.',
}

function suggestion(feature: ZoneFeature, reason: Reason | undefined): string {
  if (!reason) return 'No suitable site was sampled. Try a larger patch or shuffle the brush and paint again.'
  if (reason === 'density' && feature === 'farmstead') return `Farms need at least ${MIN_FARM_DENSITY}% density. Select this pasture and raise its density.`
  if (reason !== 'surface') return advice[reason]
  const { surface } = FEATURE_LAYOUTS[feature]
  if (surface === 'shore') return 'This plant needs a shoreline. Paint across the edge of the water.'
  if (surface === 'water') return 'Try painting over water near the shore. This spot needs space for aquatic plants.'
  return advice.surface
}

// A site that made it through sampling says more than cells skipped by the density roll.
const stages: readonly (readonly Reason[])[] = [
  ['spacing', 'obstacle', 'surface', 'road', 'distance'], ['room', 'site'], ['density'],
]

function bestExample(failures: KindStats['failures']) {
  for (const stage of stages) {
    let best: { reason: Reason; sample: Example } | undefined
    for (const reason of stage) {
      const sample = failures.get(reason)
      if (sample && sample.count > (best?.sample.count ?? 0)) best = { reason, sample }
    }
    if (best) return best
  }
}

function summarize(stats: KindStats): ZoneReview {
  const { firstCell, label, landmark, total, placed, site } = stats
  const feature = featureNames[landmark] ?? 'Landmarks'
  const counts = { kind: firstCell.kind, label, feature, total, placed }
  if (site) return { ...counts, position: site }
  const example = bestExample(stats.failures)
  const position = example?.sample.position ?? {
    x: firstCell.x * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE, y: firstCell.y * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE,
  }
  return { ...counts, position, tip: suggestion(landmark, example?.reason), ...(example && { reason: example.reason }) }
}

// A market takes the place of a cottage on the same village lot.
function matchesLandmark(landmark: ZoneFeature, feature: ZoneFeature) {
  return landmark === feature || (landmark === 'cottage' && feature === 'market')
}

function recordFailure(byKind: Map<ZoneKind, KindStats>, event: ZoneRejection) {
  const stats = byKind.get(event.kind)
  if (!stats || !matchesLandmark(stats.landmark, event.feature)) return
  const existing = stats.failures.get(event.reason)
  if (existing) existing.count++
  else stats.failures.set(event.reason, { position: { x: event.x, y: event.y }, count: 1 })
}

const BATCH = 512

/** Collect one example per reason and zone type, even for very large authored grids. */
export function* reviewEditorZones(editor: EditorState, geometry: TrackGeometry) {
  const zones = activeSceneryZones(editor)
  const byKind = new Map<ZoneKind, KindStats>()
  const { environmentId, trees, scenery } = editor
  for (const [index, cell] of zones.entries()) {
    if (index % BATCH === 0) yield
    if (byKind.has(cell.kind)) continue
    const definition = zoneDefinition(environmentId, cell.kind)
    byKind.set(cell.kind, { label: definition.full, landmark: definition.thumbnail, firstCell: cell,
      failures: new Map(), total: 0, placed: 0 })
  }
  const plan = createReviewedZonePlacement({ zones, geometry, trees, scenery, environmentId }, event => recordFailure(byKind, event))
  const items = yield* plan.steps()
  for (const [index, item] of items.entries()) {
    if (index % BATCH === 0) yield
    const stats = byKind.get(item.kind)
    if (stats) recordItem(stats, item)
  }
  return { items, reviews: Array.from(byKind.values(), summarize) }
}

function recordItem(stats: KindStats, item: ZoneItem) {
  stats.total++
  if (!matchesLandmark(stats.landmark, item.feature)) return
  stats.placed++
  stats.site ??= { x: item.x, y: item.y }
}
