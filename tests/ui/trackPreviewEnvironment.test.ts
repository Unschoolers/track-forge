// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createTrackPreview } from '@/ui/modals/trackPreview'

describe('track preview presentation', () => {
  it('keeps every environment transparent while showing the entire circuit', () => {
    const track = createStarterTrack(asTrackId('preview'), 1)
    const path = new TrackGeometryService().get(track).path
    const defaultPreview = createTrackPreview(path)
    expect(defaultPreview.style.backgroundColor).toBe('')
    expect(defaultPreview.querySelectorAll('.track-preview-halo')).toHaveLength(1)
    expect(new Set([...defaultPreview.querySelectorAll<SVGPathElement>('.track-preview-route')]
      .map(route => route.dataset.surface))).toEqual(new Set(['street', 'dirt', 'ice']))
    expect(defaultPreview.querySelector('.track-preview-halo')?.getAttribute('d')).toMatch(/^M .* Z$/)
    expect(defaultPreview.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
    for (const environment of ['grass', 'cityscape', 'desert'] as const) {
      const preview = createTrackPreview(path, track.points[0], environment)
      expect(preview.style.backgroundColor).toBe('')
      expect(preview.dataset.environment).toBe(environment)
      expect(preview.getAttribute('viewBox')).toBe(defaultPreview.getAttribute('viewBox'))
      expect([...preview.querySelectorAll('.track-preview-route')].map(route => route.getAttribute('d')))
        .toEqual([...defaultPreview.querySelectorAll('.track-preview-route')].map(route => route.getAttribute('d')))
    }
  })
})

describe('simple track preview surfaces', () => {
  it('colors outgoing segments and the closing edge using their own surfaces', () => {
    const preview = createTrackPreview({ closed: true, points: [
      { x: 0, y: 0, surface: 'street' },
      { x: 10, y: 0, surface: 'dirt' },
      { x: 10, y: 10, surface: 'ice' },
    ] })
    const routes = [...preview.querySelectorAll<SVGPathElement>('.track-preview-route')]
    expect(routes.map(route => route.dataset.surface)).toEqual(['street', 'dirt', 'ice'])
    expect(routes.map(route => route.getAttribute('stroke'))).toEqual(['#17191b', '#95633b', '#9bdcf1'])
    expect(routes[2]?.getAttribute('d')).toBe('M 10 10 L 0 0')
  })

  it('does not paint the final point as an outgoing segment on an open route', () => {
    const preview = createTrackPreview({ closed: false, points: [
      { x: 0, y: 0, surface: 'dirt' },
      { x: 10, y: 0, surface: 'dirt' },
      { x: 10, y: 10, surface: 'ice' },
    ] })
    expect(preview.querySelectorAll('.track-preview-route')).toHaveLength(1)
    expect(preview.querySelector<SVGPathElement>('.track-preview-route')?.dataset.surface).toBe('dirt')
  })

  it('defaults older surface-free previews to street', () => {
    const preview = createTrackPreview({ closed: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] })
    expect(preview.querySelector<SVGPathElement>('.track-preview-route')?.dataset.surface).toBe('street')
  })

  it('fits the alternate arm in the viewBox and draws both surfaces', () => {
    const preview = createTrackPreview({
      closed: false, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      splits: [{ path: { closed: false, points: [
        { x: 0, y: 0, surface: 'dirt' }, { x: 50, y: -100, surface: 'dirt' }, { x: 100, y: 0 },
      ] } }],
    })
    expect(preview.getAttribute('viewBox')).toBe('-10 -110 120 120')
    expect(preview.querySelector('.track-preview-route[data-surface="dirt"]')?.getAttribute('d')).toBe('M 0 0 L 50 -100 L 100 0')
  })
})

it('retains the single-point preview and a visible shoulder for dark roads', () => {
  const preview = createTrackPreview({ closed: false, points: [{ x: 4, y: 5, surface: 'street' }] })
  expect(preview.querySelector('.track-preview-route')?.getAttribute('d')).toBe('M 4 5')
  const shoulder = preview.querySelector<SVGPathElement>('.track-preview-halo')
  expect(shoulder?.getAttribute('stroke')).toBe('#d5dce2')
  expect(shoulder?.style.display).toBe('inline')
})
