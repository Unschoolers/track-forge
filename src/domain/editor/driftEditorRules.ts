import { driftControls } from '@/domain/track/driftTrack'
import { normalizeClosedLoop } from '@/domain/editor/editorGeometry'
import { driftRoadWithinLengthLimit, isDriftPosition } from '@/domain/race/driftLayouts'
import type { RouteKind, TrackPoint, Vector2 } from '@/domain/model'

const DRIFT_COMMANDS = new Set([
  'set-route-kind', 'set-drift-rules', 'begin-gesture', 'add-point', 'move-point', 'erase-point', 'insert-point',
  'set-environment', 'set-texture-paint', 'set-scenery-zones', 'transform-scenery', 'add-scenery-prop',
  'move-scenery-prop', 'erase-scenery-prop', 'move-tree', 'add-tree', 'set-tree-season', 'erase-tree',
  'clear', 'finalize-draw', 'normalize-loop', 'reverse-track-direction', 'expand', 'end-gesture', 'cancel-gesture', 'undo', 'redo',
])

export function isDriftEditorCommand(type: string): boolean {
  return DRIFT_COMMANDS.has(type)
}

export function validDriftPosition(position: Vector2): boolean {
  return isDriftPosition(position)
}

export function validDriftRoad(routeKind: RouteKind, points: readonly TrackPoint[]): boolean {
  return points.every(isDriftPosition) && driftRoadWithinLengthLimit({ routeKind, points })
}

export function driftRoutePoints(points: readonly TrackPoint[], routeKind: RouteKind): readonly TrackPoint[] {
  if (routeKind === 'point-to-point') return driftControls(points, 'circuit')
  return normalizeClosedLoop(points, true)
}

export function driftStreetPoint(point: TrackPoint): TrackPoint {
  return { ...point, surface: 'street', curve: 'smooth', tension: 0.5 }
}
