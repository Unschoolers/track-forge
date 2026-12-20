import type { AppSnapshot } from '@/application/appState'
import { pendingQuestRewards } from '@/domain/progression/quests'
import { forgeSpinCount } from '@/domain/progression/forgePass'
import { createHomeNavigationIcon, type HomeNavigationIconKind } from '@/ui/components/homeNavigationIcon'
import { createPassShortcut } from '@/ui/components/passShortcut'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createHomePlay } from './homePlay'
import type { HomeActions } from './homeScreen'

function destination(label: string, kind: HomeNavigationIconKind, open: () => void) {
  const action = createMenuAction(label, kind, open)
  action.prepend(createHomeNavigationIcon(kind))
  return action
}

function trackOptions(actions: HomeActions) {
  const myTracks = createMenuAction('My tracks', 'my-tracks', actions.race)
  myTracks.prepend(createHomeNavigationIcon('tracks'))
  const items = [myTracks]
  if (actions.discover) items.push(destination('Discover', 'discover', actions.discover))
  items.push(destination('Create', 'editor', actions.edit))
  return items
}

function rewardOptions(state: AppSnapshot, actions: HomeActions) {
  const items: HTMLButtonElement[] = []
  const progress = state.quests
  const count = progress && actions.quests ? pendingQuestRewards(progress.ledger) : 0
  if (progress && actions.quests) {
    const quests = createMenuAction('Quests', 'quests', actions.quests)
    quests.prepend(createRaceIcon('weekly', 'home-navigation-icon'))
    if (count) {
      const ready = `${count + (count === 1 ? ' reward' : ' rewards')} ready to redeem`
      quests.append(element('span', 'career-ready-badge', String(count)))
      quests.setAttribute('aria-label', `Quests · ${ready}`)
    }
    items.push(quests)
  }
  if (actions.forgePass) items.push(createPassShortcut(progress?.forgePass, actions.forgePass))
  const spins = actions.forgePass && progress?.forgePass ? forgeSpinCount(progress.forgePass) : 0
  return { items, ready: count + spins }
}

/** Tracks and Rewards temporarily occupy the play area. No modal or additional navigation stack. */
export function appendHomeNavigation(footer: HTMLElement, state: AppSnapshot, actions: HomeActions) {
  const play = createHomePlay(state, actions)
  const nav = createUiSurface('nav', 'home-navigation')
  nav.setAttribute('aria-label', 'Main menu')
  let active: { trigger: HTMLButtonElement; panel: HTMLElement } | undefined
  function close() {
    if (!active) return
    active.panel.hidden = true
    active.trigger.setAttribute('aria-expanded', 'false')
    active.trigger.focus({ preventScroll: true })
    active = undefined
    play.hidden = false
  }
  function group(label: string, kind: 'tracks' | 'rewards', items: HTMLButtonElement[]) {
    const panel = createUiSurface('section', 'home-destinations', 'dense')
    panel.setAttribute('aria-label', label)
    panel.hidden = true
    const trigger = destination(label, kind, () => {
      const wasOpen = active?.panel === panel
      close()
      if (wasOpen) return
      active = { trigger, panel }
      play.hidden = true
      panel.hidden = false
      trigger.setAttribute('aria-expanded', 'true')
      items[0]?.focus({ preventScroll: true })
    })
    trigger.setAttribute('aria-expanded', 'false')
    const back = createMenuAction('‹  Back', 'home-back', close)
    panel.append(back, ...items)
    footer.append(panel)
    nav.append(trigger)
    return trigger
  }
  group('Tracks', 'tracks', trackOptions(actions))
  if (actions.garage) nav.append(destination('Garage', 'garage', actions.garage))
  if (actions.collection) {
    const control = destination('Collection', 'collection', actions.collection)
    if (state.quests?.racerCards?.some(card => !card.revealed)) {
      control.classList.add('home-collection-unread')
      control.setAttribute('aria-label', 'Collection · New racer cards')
    }
    nav.append(control)
  }
  const rewards = rewardOptions(state, actions)
  if (rewards.items.length) {
    const trigger = group('Rewards', 'rewards', rewards.items)
    if (rewards.ready) {
      trigger.classList.add('home-collection-unread')
      trigger.setAttribute('aria-label', `Rewards · ${rewards.ready} ready`)
    }
  }
  footer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault()
      close()
    }
  })
  footer.append(play, nav)
}
