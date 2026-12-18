import { button, createUiSurface, element } from '@/ui/dom'
import type { RaceLookup } from './races/raceEvidence'
import './recentPlayers.css'

interface RecentPlayer {
  lookup: RaceLookup
  name: string
  artwork?: string
  id?: string
}

export function createRecentPlayers() {
  const root = createUiSurface('section', 'admin-recent-players', 'dense')
  root.setAttribute('aria-label', 'Recent players')
  const list = element('div', 'admin-recent-player-list')
  root.append(element('h2', '', 'Recent players'), list)
  let entries: RecentPlayer[] = []
  let open: ((lookup: RaceLookup) => void) | undefined

  function render() {
    root.hidden = entries.length === 0
    list.replaceChildren(...entries.map(entry => {
      const control = button(entry.name, 'admin-recent-player', () => open?.(entry.lookup), 'tf-menu-action')
      const portrait = element('span', 'admin-recent-player-avatar', Array.from(entry.name.trim())[0]?.toUpperCase() ?? '?')
      portrait.setAttribute('aria-hidden', 'true')
      if (entry.artwork) {
        const image = element('img')
        image.alt = ''
        image.src = entry.artwork
        image.addEventListener('error', () => image.remove(), { once: true })
        portrait.append(image)
      }
      control.prepend(portrait)
      return control
    }))
  }

  function remember(lookup: RaceLookup, name: string, artwork?: string, id?: string) {
    entries = [{ lookup: { ...lookup }, name, ...(artwork ? { artwork } : {}), ...(id ? { id } : {}) },
      ...entries.filter(entry => !(id && entry.id === id) &&
        (entry.lookup.mode !== lookup.mode || entry.lookup.value !== lookup.value))].slice(0, 5)
    render()
  }
  render()
  return {
    element: root,
    remember,
    onOpen(callback: (lookup: RaceLookup) => void) { open = callback },
    clear() { entries = []; open = undefined; render() },
  }
}

export type RecentPlayers = ReturnType<typeof createRecentPlayers>
