import { equippedRacerArtwork, equippedRacerRank } from '@/presentation/racerArtwork'
import { pendingQuestRewards } from '@/domain/progression/quests'
import { cupTrackIds, cupRoundCount } from '@/application/race/circuitCup'
import { courseIdentity, nextMedalTarget, scoreCategoryLabel, timeMedal } from '@/application/race/raceRecords'
import { OFFICIAL_CIRCUITS, OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { AppSnapshot } from '@/application/appState'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createMenuDock, createMenuLayout } from '@/ui/menu/menuLayout'
import { formatRaceTime } from '@/ui/format'

interface HomeActions {
  readonly edit: () => void
  readonly race: () => void
  readonly raceAgain: () => void
  readonly discover?: (() => void) | undefined
  readonly nearby?: (() => void) | undefined
  readonly garage?: () => void
  readonly quests?: () => void
  readonly cup?: () => void
  readonly resumeCup?: () => void
  readonly options: () => void
  readonly updates?: (() => void) | undefined
}

export function createHomeScreen(
  state: AppSnapshot,
  actions: HomeActions,
): HTMLElement {
  const { root: screen, media, header, content, actions: footer } = createMenuLayout('static')
  screen.classList.add('screen', 'home-screen')
  screen.dataset.screen = 'home'

  const trackArt = element('div', 'home-artwork')
  trackArt.setAttribute('aria-hidden', 'true')
  media.append(trackArt)
  const racer = equippedRacerArtwork(state.preferences.car, state.quests)
  if (racer) {
    const avatar = element('img', 'home-racer-avatar')
    avatar.src = racer
    avatar.alt = ''
    avatar.draggable = false
    media.append(avatar)
  }

  const eyebrow = element('p', 'home-eyebrow', 'BUILD IT · RACE IT · MASTER IT')
  const title = element('h1', 'home-title')
  title.setAttribute('aria-label', 'Track Forge')
  title.append(element('span', 'home-brand-track', 'TRACK'), element('span', 'home-brand-accent', 'FORGE'))
  const brand = element('div', 'home-brand')
  brand.append(eyebrow, title)
  const rank = equippedRacerRank(state.preferences.car, state.quests)
  if (rank) brand.append(element('span', 'home-eyebrow', 'Racer card · World #' + rank))
  header.append(brand)
  const shortcuts = element('div', 'home-header-actions')
  if (actions.quests && state.quests) {
    shortcuts.append(createQuestShortcut(pendingQuestRewards(state.quests.ledger), actions.quests))
  }
  shortcuts.append(createMenuAction('Options', 'options', actions.options))
  if (actions.updates) shortcuts.append(createMenuAction('Update available', 'open-updates', actions.updates))
  header.append(shortcuts)

  const track = state.currentTrack
  const best = track ? state.scoresByTrack[track.id]?.[0] : undefined
  const details = element('section', 'home-track')
  details.setAttribute('aria-label', 'Current track')
  details.append(
    element('span', 'home-track-label', 'CURRENT TRACK'),
    element('h2', 'home-track-name', track?.name ?? 'No track selected'),
  )
  if (track) {
    details.append(element('p', 'home-track-credit', `Made by ${track.creator?.name ?? (track.id.startsWith('official-') ? 'Track Forge' : 'Unknown')}`))
    details.append(element('p', 'home-track-best', `Best time: ${best ? `${formatRaceTime(best.time)} (${scoreCategoryLabel(best)}${best.category && best.category.course !== courseIdentity(track) ? ' · past layout' : ''})` : 'no time yet'}`))
  } else {
    details.append(element('p', 'home-track-best', 'Create your first circuit'))
  }
  appendHomeProgress(details, state)
  content.append(details)

  appendHomeNavigation(footer, state, actions)
  return screen
}

function appendHomeNavigation(footer: HTMLElement, state: AppSnapshot, actions: HomeActions): void {
  const primaryDock = createMenuDock('Race')
  primaryDock.classList.add('home-primary-dock')
  const resume = state.cupProgress?.checkpoint ? actions.resumeCup : undefined
  if (resume) {
    primaryDock.append(createMenuAction('Resume Cup', 'resume-cup', resume, 'primary'))
  }
  if (state.raceAgainTrackName) {
    const label = `Race again · ${state.raceAgainTrackName}`
    const raceAgain = createMenuAction(label, 'race-again', actions.raceAgain, resume ? 'secondary' : 'primary')
    raceAgain.setAttribute('aria-label', label)
    raceAgain.replaceChildren(
      element('span', 'home-race-again-label', 'Race again'),
      element('span', 'home-race-again-track', state.raceAgainTrackName),
    )
    primaryDock.append(raceAgain)
  }
  primaryDock.append(createMenuAction('Race', 'race', actions.race, resume || state.raceAgainTrackName ? 'secondary' : 'primary'))

  // Layout-only grouping of compact controls. The individual actions own their lenses.
  const play = createUiSurface('section', 'home-play', 'dense')
  play.setAttribute('aria-label', 'Play')
  play.append(element('h2', 'home-section-title', 'Play'), primaryDock)
  const modes = element('div', 'home-play-modes')
  if (actions.cup) modes.append(createMenuAction('Cup', 'arcade-cup', actions.cup))
  if (actions.nearby) modes.append(createMenuAction('Multiplayer', 'nearby', actions.nearby))
  if (modes.childElementCount) play.append(modes)

  const navigationDock = element('nav', 'home-navigation')
  navigationDock.setAttribute('aria-label', 'Main menu')
  if (actions.discover) navigationDock.append(createMenuAction('Discover', 'discover', actions.discover))
  navigationDock.append(createMenuAction('Create', 'editor', actions.edit))
  if (actions.garage) navigationDock.append(createMenuAction('Garage', 'garage', actions.garage))
  footer.append(play, navigationDock)
}

function appendHomeProgress(details: HTMLElement, state: AppSnapshot): void {
  if (state.cupProgress?.bestPlacement) details.append(element('p', 'home-track-progress', `Best Cup placement: ${state.cupProgress.bestPlacement}`))
  const checkpoint = state.cupProgress?.checkpoint
  if (checkpoint) {
    const nextIndex = Math.min(checkpoint.index + (checkpoint.rounds.length > checkpoint.index ? 1 : 0), cupRoundCount(checkpoint) - 1)
    const id = cupTrackIds(checkpoint)[nextIndex]
    const next = [...state.tracks, ...OFFICIAL_COURSES.map(({ track: course }) => course)].find(candidate => candidate.id === id)
    details.append(element('p', 'home-track-progress', checkpoint.rounds.length === cupRoundCount(checkpoint) ? 'Cup standings ready' : `Next Cup round: ${next?.name ?? 'Track unavailable'}`))
  } else {
    const circuit = OFFICIAL_CIRCUITS.map(({ track: course }) => ({ track: course, next: nextMedalTarget(course, timeMedal(course, state.scoresByTrack[course.id] ?? [])) })).find(({ next: target }) => target)
    if (circuit?.next) details.append(element('p', 'home-track-progress', `Next target: ${circuit.track.name} · ${circuit.next.tier.toUpperCase()} ${formatRaceTime(circuit.next.time)}`))
  }
}

function createQuestShortcut(ready: number, open: () => void): HTMLElement {
  const shortcut = element('div', 'home-quest-shortcut')
  const action = createMenuAction('Quests', 'quests', open)
  action.classList.add('tf-menu-icon-action')
  const label = ready > 0 ? `Quests · ${ready} reward${ready === 1 ? '' : 's'} ready to redeem` : 'Quests'
  action.setAttribute('aria-label', label)
  action.title = label
  const ns = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(ns, 'svg')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('fill', 'none')
  icon.setAttribute('stroke', 'currentColor')
  icon.setAttribute('stroke-width', '1.8')
  icon.setAttribute('stroke-linecap', 'round')
  icon.setAttribute('stroke-linejoin', 'round')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', 'M8 21h8 M12 17v4 M7 4h10v7a5 5 0 0 1-10 0V4Z M7 6H3v2a4 4 0 0 0 4 4 M17 6h4v2a4 4 0 0 1-4 4')
  icon.append(path)
  action.replaceChildren(icon)
  shortcut.append(action)
  if (ready > 0) {
    const badge = element('span', 'home-quest-badge', '!')
    badge.setAttribute('aria-hidden', 'true')
    shortcut.append(badge)
  }
  return shortcut
}
