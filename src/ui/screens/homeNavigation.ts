import type { AppSnapshot } from '@/application/appState'
import { pendingQuestRewards } from '@/domain/progression/quests'
import { createHomeNavigationIcon, type HomeNavigationIconKind } from '@/ui/components/homeNavigationIcon'
import { createUiSurface } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createHomePlay } from './homePlay'
import type { HomeActions } from './homeActions'

function destination(label: string, kind: HomeNavigationIconKind, open: () => void) {
  const action = createMenuAction(label, kind, open)
  action.prepend(createHomeNavigationIcon(kind))
  return action
}

function trackOptions(actions: HomeActions) {
  const myTracks = createMenuAction('Choose track', 'my-tracks', actions.race)
  myTracks.prepend(createHomeNavigationIcon('tracks'))
  const items = [myTracks]
  if (actions.discover) items.push(destination('Discover', 'discover', actions.discover))
  items.push(destination('Create', 'editor', actions.edit))
  return items
}

/** Tracks occupies the play area until dismissed. No modal or additional navigation stack. */
function trackMenu(play: HTMLElement, actions: HomeActions) {
  const panel = createUiSurface('section', 'home-destinations', 'dense')
  panel.setAttribute('aria-label', 'Tracks')
  panel.hidden = true
  const items = trackOptions(actions)
  const trigger = destination('Tracks', 'tracks', () => toggle(panel.hidden === true))
  trigger.setAttribute('aria-expanded', 'false')
  const back = createMenuAction('‹  Back', 'home-back', () => toggle(false))
  panel.append(back, ...items)

  function toggle(open: boolean) {
    play.hidden = open
    panel.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
    const focus = open ? items[0] : trigger
    focus?.focus({ preventScroll: true })
  }
  return { panel, trigger, back }
}

export function appendHomeNavigation(footer: HTMLElement, state: AppSnapshot, actions: HomeActions) {
  const play = createHomePlay(state, actions)
  const nav = createUiSurface('nav', 'home-navigation')
  nav.setAttribute('aria-label', 'Main menu')
  const tracks = trackMenu(play, actions)
  nav.append(tracks.trigger)
  if (actions.garage) nav.append(destination('Garage', 'garage', actions.garage))
  if (actions.shop) nav.append(destination('Shop', 'shop', actions.shop))
  if (actions.collection) {
    const control = destination('Collection', 'collection', actions.collection)
    if (state.quests?.racerCards?.some(card => !card.revealed)) {
      control.classList.add('home-collection-unread')
      control.setAttribute('aria-label', 'Collection · New racer cards')
    }
    nav.append(control)
  }
  if (state.quests && actions.quests) {
    const quests = destination('Quests', 'quests', actions.quests)
    const count = pendingQuestRewards(state.quests.ledger)
    if (count) {
      quests.classList.add('home-rewards-ready')
      quests.setAttribute('aria-label', `Quests · ${count} reward${count === 1 ? '' : 's'} ready to redeem`)
    }
    nav.append(quests)
  }
  footer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !tracks.panel.hidden) {
      event.preventDefault()
      tracks.back.click()
    }
  })
  footer.append(tracks.panel, play, nav)
}
