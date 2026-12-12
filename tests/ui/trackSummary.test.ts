// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { createTrackSummary } from '@/ui/components/trackSummary'

describe('shared track summary', () => {
  it('renders the route, accessible creator, optional ghost and caller actions', () => {
    const action = document.createElement('button')
    action.textContent = 'Race'
    const summary = createTrackSummary({
      path: { points: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 4 }, { x: 2, y: 4 }, { x: 2, y: 1 }], closed: true },
      title: 'Hairpin circuit', author: 'A very long creator name that should remain identifiable',
      ghostTime: 'Ghost · 01:24.500', actions: [action],
    })

    expect(summary.preview.querySelector('.track-preview-route')?.getAttribute('d')).toContain('Z')
    expect(summary.copy.querySelector('.track-card-name')?.textContent).toBe('Hairpin circuit')
    expect(summary.copy.querySelector('.track-creator-name')?.getAttribute('aria-label'))
      .toBe('Created by A very long creator name that should remain identifiable')
    expect(summary.copy.querySelector('.track-summary-ghost')?.textContent).toBe('Ghost · 01:24.500')
    expect(summary.actions?.querySelector('button')).toBe(action)
  })

  it('supports a simple loop with no ghost or screen actions', () => {
    const summary = createTrackSummary({ path: { points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }], closed: true },
      title: 'Loop', author: 'Driver' })

    expect(summary.preview.querySelector('.track-preview-route')?.getAttribute('d')).toContain('Z')
    expect(summary.copy.querySelector('.track-summary-ghost')).toBeNull()
    expect(summary.actions).toBeUndefined()
  })
})
