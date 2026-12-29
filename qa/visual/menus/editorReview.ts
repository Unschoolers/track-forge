import { createEditorState } from '@/domain/editor/editorState'
import type { ZoneKind } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createEditorReview } from '@/ui/modals/editorReview'
import { menuState, noop, onDispose, track } from './fixtures'

const route = { horizontal: 3.4, vertical: 1.24, openLength: 24 }
const field = { x: -6, y: -3, width: 12, height: 6, sparse: 25, full: 80 }
const forest = { x: -19, y: -11, width: 11, height: 8 }
const orchard = { x: 8, y: 4, width: 9, height: 8 }
function patch(kind: ZoneKind, rect: typeof forest, density: number) {
  return Array.from({ length: rect.width * rect.height }, (_, i) => ({
    x: rect.x + i % rect.width, y: rect.y + Math.floor(i / rect.width), density, seed: 73, kind,
  }))
}

export function reviewFixture(open: boolean) {
  const points = track.points.slice(0, open ? route.openLength : undefined).map(point => ({
    ...point, x: point.x * route.horizontal, y: point.y * route.vertical,
  }))
  const sceneryZones = [
    ...patch('pasture', field, open ? field.sparse : field.full),
    ...patch('dark-forest', forest, field.full),
    ...patch('orchard', orchard, field.full),
  ]
  const editor = createEditorState(points, [], track.start, track.terrain, { ...track, environmentId: 'grass', sceneryZones })
  const state = { ...menuState(), editor, currentTrack: { ...track, name: 'Clover Ridge', environmentId: 'grass' as const } }
  return { state, geometry: buildTrackGeometry({ points, terrain: editor.terrain, routeKind: editor.routeKind }) }
}

export function editorReviewPreview(open: boolean) {
  const { state, geometry } = reviewFixture(open)
  const modal = createEditorReview(state, geometry, { close: noop, show: noop, tool: noop })
  return onDispose(modal.element, modal.dispose)
}
