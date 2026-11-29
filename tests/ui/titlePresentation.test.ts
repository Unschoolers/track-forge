// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { applySessionTitleArtwork, chooseTitleArtwork, renderTitleCircuit } from '@/ui/components/titlePresentation'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

describe('startup presentation', () => {
  it('selects each of the four distinct artworks with equal-sized random intervals', () => {
    const selected = [0, 0.25, 0.5, 0.75].map(value => chooseTitleArtwork(() => value))
    expect(new Set(selected).size).toBe(4)
    expect(chooseTitleArtwork(() => 0.2499)).toBe(selected[0])
    expect(chooseTitleArtwork(() => 0.9999)).toBe(selected[3])
  })

  it('shares the startup image with static menus without choosing again', () => {
    const root = document.createElement('div')
    const image = document.createElement('img')
    const chosen = applySessionTitleArtwork(root)
    image.setAttribute('src', chosen)
    const random = vi.spyOn(Math, 'random')
    try {
      for (const name of ['track-library-modal', 'race-setup-modal', 'garage-modal', 'options-modal', 'results-modal', 'cup-modal', 'quests-modal', 'nearby-static-modal']) {
        const menu = document.createElement('section')
        menu.className = name
        root.replaceChildren(menu)
        expect(root.style.getPropertyValue('--session-artwork-image')).toBe(`url("${image.getAttribute('src')}")`)
        expect(applySessionTitleArtwork(root)).toBe(chosen)
      }
      expect(random).not.toHaveBeenCalled()
    } finally {
      random.mockRestore()
    }
  })

  it('uses the session artwork for every formerly hardcoded static menu background', () => {
    for (const style of ['home-menu', 'menu-glass', 'nearby-glass', 'track-library', 'race-setup', 'garage-glass', 'cup-glass']) {
      const css = readFileSync(`src/styles/${style}.css`, 'utf8')
      expect(css).toContain('var(--session-artwork-image, none)')
      expect(css).not.toMatch(/city-harbor(?:-portrait)?\.webp/)
    }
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
