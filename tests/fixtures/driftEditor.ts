import { driftPresentation } from '@/application/editor/driftDraft'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { circuit, type Layout } from '@/domain/race/driftLayouts'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { menuState } from '../../qa/visual/menus/fixtures'

export function savedDrift(layout: Layout = circuit) {
  return { ...trackFromDriftLayout(layout, 'Harbor Loop'), id: asTrackId('loop'), origin: 'local' as const }
}

export function driftEditorState(layout: Layout = circuit) {
  const base = menuState()
  const track = savedDrift(layout)
  return driftPresentation({ ...base, mode: 'editor', overlay: { type: 'none' }, currentTrack: track, tracks: [track],
    editor: createEditorState(track.points, track.trees, track.start, track.terrain, track) }, base)
}
