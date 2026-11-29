// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { chooseTitleArtwork, renderTitleCircuit } from '@/ui/components/titlePresentation'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

describe('startup presentation', () => {
  it('selects each of the four distinct artworks with equal-sized random intervals', () => {
    const selected = [0, 0.25, 0.5, 0.75].map(value => chooseTitleArtwork(() => value))
    expect(new Set(selected).size).toBe(4)
    expect(chooseTitleArtwork(() => 0.2499)).toBe(selected[0])
    expect(chooseTitleArtwork(() => 0.9999)).toBe(selected[3])
  })

  it('renders the last circuit using its real route and literal track name', () => {
    const track = OFFICIAL_COURSES[0]?.track
    if (!track) throw new Error('Expected an official course')
    const path = new TrackGeometryService().get(track).path
    const root = document.createElement('div')
    root.hidden = true
    renderTitleCircuit(root, '<b>My track</b>', path)
    expect(root.hidden).toBe(false)
    expect(root.querySelector('.title-screen__circuit-name')?.textContent).toBe('<b>My track</b>')
    expect(root.querySelector('b')).toBeNull()
    expect(root.querySelector('.track-preview-route')?.getAttribute('d')).toContain('M ')
  })
})
