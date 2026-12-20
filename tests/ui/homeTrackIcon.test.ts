// @vitest-environment jsdom

import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { raceAgainTrackFields, type AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createHomeTrackIcon } from '@/ui/components/homeTrackIcon'
import { createTrackPreview } from '@/ui/components/trackSummary'

const first = createStarterTrack(asTrackId('first'), 1)
const geometry = new TrackGeometryService()
const second = { ...first, id: asTrackId('second'), points: first.points.map(point => ({ ...point, x: point.x * 2 })) }
const state: AppSnapshot = {
  mode: 'home', paused: false, overlay: { type: 'none' }, tracks: [first, second], currentTrack: first,
  editor: createEditorState(first.points, first.trees),
  editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: 48 },
    grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null },
  preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  scoresByTrack: {}, notice: null,
}

describe('home track outline', () => {
  it('uses the rematch ID even when the current track has the same name', () => {
    const icon = createHomeTrackIcon({ ...state, ...raceAgainTrackFields(second) }, geometry)
    const preview = createTrackPreview(geometry.get(second).path)
    expect(icon.classList.contains('home-track-icon')).toBe(true)
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.querySelectorAll('path')).toHaveLength(1)
    expect(icon.querySelector('path')?.getAttribute('d')).toBe(preview.querySelector('.track-preview-halo')?.getAttribute('d'))
    expect(icon.getAttribute('color')).toBe('#fff')
    expect(icon.querySelector('path')?.getAttribute('stroke')).toBe('currentColor')
  })

  it('resolves an official course absent from the local library', () => {
    const official = requireFixture(OFFICIAL_COURSES[0]).track
    const icon = createHomeTrackIcon({ ...state, tracks: [], ...raceAgainTrackFields(official) }, geometry)
    const preview = createTrackPreview(geometry.get(official).path)
    expect(icon.querySelector('path')?.getAttribute('d')).toBe(preview.querySelector('.track-preview-halo')?.getAttribute('d'))
  })

  it('uses the generic flag when the ID is absent or unavailable, regardless of name', () => {
    const fallback = createHomeTrackIcon({ ...state, raceAgainTrackName: first.name }, geometry)
    const missing = createHomeTrackIcon({ ...state, raceAgainTrackName: first.name, raceAgainTrackId: asTrackId('missing') }, geometry)
    expect(fallback.querySelectorAll('path').length).toBeGreaterThan(1)
    expect(missing.outerHTML).toBe(fallback.outerHTML)
    expect(createHomeTrackIcon({ ...state, ...raceAgainTrackFields(first) }).outerHTML).toBe(fallback.outerHTML)
    expect(raceAgainTrackFields(undefined)).toEqual({ raceAgainTrackName: undefined, raceAgainTrackId: undefined })
  })
})
