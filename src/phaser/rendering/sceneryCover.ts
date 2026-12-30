import type { TerrainElevation, ElevationAnchor } from './terrainElevation'
import type { Track, Vector2 } from '@/domain/model'
import { sceneryScale, TREE_SIZE } from '@/domain/track/sceneryTransform'
import { getTrackEnvironment } from '@/presentation/environments'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { ZonePointIndex } from '@/presentation/environments/zonePlacementConstraints'
import { isTallProp, isTallZoneItem } from './sceneryHeight'

// Only cue a player well inside the solid part of a stamp. Its full bounds
// include transparent gutters, roads, projected shadows and swaying edges.
const CORE = { canopy: .34, landmark: .28, prop: .58 }

function inside(point: Vector2, center: Vector2, radius: number): boolean {
  const dx = point.x - center.x, dy = point.y - center.y
  return dx * dx + dy * dy < radius * radius
}

export function zoneCoversPlayer(point: Vector2, items: readonly ZoneItem[]): boolean {
  for (const item of items) {
    // The spaces between spectators leave the driver visible.
    if (item.feature === 'crowd' || !isTallZoneItem(item)) continue
    const { feature, size } = item
    const tree = feature === 'tree' || feature === 'pine' || feature === 'birch'
    if (inside(point, item, size * (tree ? CORE.canopy : CORE.landmark))) return true
  }
  return false
}

export function manualSceneryCover(
  { environmentId, trees, scenery }: Pick<Track, 'environmentId' | 'trees' | 'scenery'>, elevation?: TerrainElevation,
) {
  if (!trees.length && !scenery?.length) return
  const index = new ZonePointIndex<Vector2 & { radius: number; anchor: ElevationAnchor | undefined }>()
  let reach = 0
  function add({ x, y }: Vector2, radius: number) {
    reach = Math.max(reach, radius)
    index.add({ x, y, radius, anchor: elevation?.anchor(x, y) })
  }
  for (const tree of trees) add(tree, TREE_SIZE * sceneryScale(tree) * CORE.canopy)
  const art = getTrackEnvironment(environmentId).scenery
  for (const prop of scenery ?? []) {
    const shape = art[prop.kind]
    if (shape && isTallProp(prop.kind)) add(prop, shape.radius * sceneryScale(prop) * CORE.prop)
  }
  if (!reach) return
  return (point: Vector2) => {
    for (const item of index.nearby(point, reach + (elevation?.coverPadding(point) ?? 0))) {
      if (item.anchor && elevation) item.anchor.project(elevation.centerX, elevation.centerY)
      if (inside(point, item.anchor ?? item, item.radius)) return true
    }
    return false
  }
}
