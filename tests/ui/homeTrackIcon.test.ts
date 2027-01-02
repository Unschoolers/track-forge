// @vitest-environment jsdom

import { createAppSnapshot } from '../fixtures/visualAppSnapshot'
import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { raceAgainTrackFields } from '@/application/appState'
import { asTrackId } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createHomeTrackIcon } from '@/ui/components/homeTrackIcon'
import { createTrackPreview } from '@/ui/components/trackSummary'

const first = createStarterTrack(asTrackId('first'), 1)
const geometry = new TrackGeometryService()
const second = { ...first, id: asTrackId('second'), points: first.points.map(point => ({ ...point, x: point.x * 2 })) }
const state = createAppSnapshot(first, { tracks: [first, second] })

describe('home track outline', () => {
  it('uses the rematch ID even when the current track has the same name', () => {
    const icon = requireFixture(createHomeTrackIcon({ ...state, ...raceAgainTrackFields(second) }, geometry))
    const preview = createTrackPreview(geometry.get(second).path)
    expect(icon.classList.contains('home-track-icon')).toBe(true)
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.querySelectorAll('path')).toHaveLength(1)
    expect(icon.querySelector('path')?.getAttribute('d')).toBe(preview.querySelector('.track-preview-halo')?.getAttribute('d'))
    expect(icon.querySelector('path')?.getAttribute('stroke')).toBe('currentColor')
  })

  it('resolves an official course absent from the local library', () => {
    const official = requireFixture(OFFICIAL_COURSES[0]).track
    const icon = requireFixture(createHomeTrackIcon({ ...state, tracks: [], ...raceAgainTrackFields(official) }, geometry))
    const preview = createTrackPreview(geometry.get(official).path)
    expect(icon.querySelector('path')?.getAttribute('d')).toBe(preview.querySelector('.track-preview-halo')?.getAttribute('d'))
  })

  it('leaves the existing race flag alone when the ID is absent or unavailable, regardless of name', () => {
    const fallback = createHomeTrackIcon({ ...state, raceAgainTrackName: first.name }, geometry)
    const missing = createHomeTrackIcon({ ...state, raceAgainTrackName: first.name, raceAgainTrackId: asTrackId('missing') }, geometry)
    expect(fallback).toBeUndefined()
    expect(missing).toBeUndefined()
    expect(createHomeTrackIcon({ ...state, ...raceAgainTrackFields(first) })).toBeUndefined()
    expect(raceAgainTrackFields(undefined)).toEqual({ raceAgainTrackName: undefined, raceAgainTrackId: undefined })
  })
})
