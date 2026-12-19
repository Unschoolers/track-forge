import { createPassShortcut } from '@/ui/components/passShortcut'
import { createSocialIcon } from '@/ui/components/socialIcon'
import { createHomeHeroIcon, createHomeNavigationIcon, type HomeNavigationIconKind } from '@/ui/components/homeNavigationIcon'
import { createCareerShortcut } from '@/ui/components/careerShortcut'
import { attachAvatarPlacement } from '@/ui/components/avatarStickerEditor'
import type { AvatarPlacement } from '@/application/avatarPlacement'
import { createAvatarSticker } from '@/ui/components/avatarSticker'
import { menuRacer, equippedRacerRank, racerArtwork, setRacerImage } from '@/presentation/racerArtwork'
import { isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { createRaceIcon } from '@/ui/components/raceIcon'
import type { CarId } from '@/domain/model'
import { pendingQuestRewards } from '@/domain/progression/quests'
import { cupTrackIds, cupRoundCount, cupDisplayName, unfinishedCup } from '@/application/race/circuitCup'
import type { AppSnapshot } from '@/application/appState'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createMenuDock, createMenuLayout } from '@/ui/menu/menuLayout'

interface HomeActions {
  readonly guest?: boolean
  readonly edit: () => void
  readonly race: () => void
  readonly raceAgain: () => void
  readonly discover?: (() => void) | undefined
  readonly nearby?: (() => void) | undefined
  readonly garage?: () => void
  readonly collection?: () => void
  readonly inbox?: (() => void) | undefined
  readonly friends?: (() => void) | undefined
  readonly unreadInbox?: number
  readonly forgePass?: () => void
  readonly quests?: () => void
  readonly career?: () => void
  readonly cup?: () => void
  readonly resumeCup?: () => void
  readonly placeRacer?: (placement: AvatarPlacement) => boolean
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
  const racer = actions.guest ? undefined : menuRacer(state.quests)
  if (racer) {
    const image = createAvatarSticker(racer.artwork, 'home-racer-avatar', state.preferences.avatarPlacements?.home)
    setRacerImage(image, racer.artwork, racerArtwork(racer.car))
    media.append(image)
    if (actions.placeRacer) {
      const place = attachAvatarPlacement(screen, media, image, { value: state.preferences.avatarPlacements?.home,
        save: actions.placeRacer, chrome: [header, content, footer] })
      content.append(place)
    }
  }

  const title = element('h1', 'home-title')
  title.setAttribute('aria-label', 'Track Forge')
  title.append(element('span', 'home-brand-track', 'TRACK'), element('span', 'home-brand-accent', 'FORGE'))
  const brand = element('div', 'home-brand')
  brand.append(title)
  const rank = racer && equippedRacerRank(racer.car, state.quests)
  if (rank) {
    const badge = element('span', 'home-rank', `World #${rank}`)
    badge.setAttribute('aria-label', `Racer card · World #${rank}`)
    brand.append(badge)
  }
  header.append(brand)
  appendHomeShortcuts(header, state, actions)

  const track = state.currentTrack
  const details = element('section', 'home-track')
  details.setAttribute('aria-label', 'Current track')
  details.append(
    element('span', 'home-track-label', 'CURRENT TRACK'),
    element('h2', 'home-track-name', track?.name ?? 'No track selected'),
  )
  content.prepend(details)
  if (actions.forgePass) content.prepend(createPassShortcut(state.quests?.forgePass, actions.forgePass))
  if (state.career && actions.career) content.prepend(createCareerShortcut(state.career.progress, actions.career))

  appendHomeNavigation(footer, state, actions)
  return screen
}

function appendHomeShortcuts(header: HTMLElement, state: AppSnapshot, actions: HomeActions): void {
  const shortcuts = element('div', 'home-header-actions')
  if (actions.quests && state.quests) {
    shortcuts.append(createQuestShortcut(pendingQuestRewards(state.quests.ledger), actions.quests))
  }
  if (actions.inbox) {
    const shortcut = element('div', 'home-quest-shortcut')
    shortcut.dataset.inboxShortcut = ''
    shortcut.append(createHeaderIcon('Inbox', 'inbox', actions.inbox, 'M3 5h18v14H3z M3 6l9 7 9-7'))
    const badge = element('span', 'home-quest-badge inbox-badge')
    badge.setAttribute('aria-hidden', 'true')
    shortcut.append(badge)
    updateInboxShortcut(shortcut, actions.unreadInbox ?? 0)
    shortcuts.append(shortcut)
  }
  if (actions.friends) shortcuts.append(createHeaderIcon('Friends', 'friends', actions.friends, createSocialIcon('friends')))
  const optionsShortcut = element('div', 'home-quest-shortcut')
  optionsShortcut.append(createHeaderIcon('Options', 'options', actions.options, 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M10 2h4l.5 3 2 .8 2.5-1.8 2.8 2.8-1.8 2.5.8 2 3 .5v4l-3 .5-.8 2 1.8 2.5-2.8 2.8-2.5-1.8-2 .8-.5 3h-4l-.5-3-2-.8-2.5 1.8-2.8-2.8 1.8-2.5-.8-2-3-.5v-4l3-.5.8-2-1.8-2.5 2.8-2.8 2.5 1.8 2-.8z', '-1 0 26 28'))
  const syncBadge = element('span', 'home-sync-badge')
  syncBadge.hidden = true
  syncBadge.setAttribute('aria-hidden', 'true')
  optionsShortcut.append(syncBadge)
  shortcuts.append(optionsShortcut)
  if (actions.updates) shortcuts.append(createMenuAction('Update available', 'open-updates', actions.updates))
  header.append(shortcuts)
}

type HomeCupTheme = { readonly car?: CarId; readonly subtitle: string }

function homeCupTheme(state: AppSnapshot, now: number): HomeCupTheme {
  const menu = state.weeklyCupMenu
  if (menu?.status === 'ready') {
    const configuration = menu.configuration
    const window = configuration.effectiveWindow ?? configuration.snapshot
    if (now >= window.startsAt && now < window.endsAt) {
      return { car: configuration.snapshot.car, subtitle: cupDisplayTitle(configuration) }
    }
  }
  const week = weeklyCupId(now)
  if (state.quests?.source === 'cloud') {
    const car = state.quests.ledger.weekly.id === week ? state.quests.featuredPaintCar : undefined
    return car ? { car, subtitle: 'Weekly prizes' } : { subtitle: 'Weekly prizes' }
  }
  if (!isWeeklyCupId(week)) return { subtitle: 'Weekly prizes' }
  const cup = weeklyCup(week)
  return { car: cup.car, subtitle: cup.title }
}

function createHomeRaceAction(state: AppSnapshot, actions: HomeActions): HTMLButtonElement {
  const trackName = state.raceAgainTrackName
  const label = trackName ? 'Race again' : 'Race'
  const race = createMenuAction(label, trackName ? 'race-again' : 'race', trackName ? actions.raceAgain : actions.race, 'primary')
  race.classList.add('home-hero-action', 'home-hero-race')
  race.setAttribute('aria-label', trackName ? `${label} · ${trackName}` : label)
  race.replaceChildren(
    createHomeHeroIcon('race'),
    element('span', 'home-hero-title home-race-again-label', label),
    element('span', 'home-hero-subtitle home-race-again-track', trackName ?? 'Choose your circuit'),
  )
  return race
}

function createHomeCupAction(state: AppSnapshot, open: () => void): HTMLButtonElement {
  const theme = homeCupTheme(state, Date.now())
  const cup = createMenuAction('Cup', 'arcade-cup', open)
  cup.classList.add('home-hero-action', 'home-hero-cup')
  if (theme.car) cup.dataset.featuredCar = theme.car
  cup.setAttribute('aria-label', 'Cup')
  const heading = element('span', 'home-cup-heading')
  const kicker = element('span', 'home-cup-kicker', 'Weekly event')
  kicker.setAttribute('aria-hidden', 'true')
  heading.append(kicker, element('span', 'home-hero-title', 'Cup'))
  cup.replaceChildren(
    createHomeHeroIcon('cup'),
    heading,
    element('span', 'home-hero-subtitle', theme.subtitle),
  )
  cup.title = theme.subtitle
  return cup
}

function appendHomeNavigation(footer: HTMLElement, state: AppSnapshot, actions: HomeActions): void {
  const primaryDock = createMenuDock('Race and Cup')
  primaryDock.classList.add('home-primary-dock')
  primaryDock.append(createHomeRaceAction(state, actions))
  if (actions.cup) primaryDock.append(createHomeCupAction(state, actions.cup))

  // Layout-only grouping of compact controls. The individual actions own their lenses.
  const play = createUiSurface('section', 'home-play', 'dense')
  play.setAttribute('aria-label', 'Play')
  play.append(primaryDock)
  const modes = element('div', 'home-play-modes')
  if (state.raceAgainTrackName) {
    const choose = createMenuAction('Choose track', 'race', actions.race)
    choose.prepend(createRaceIcon('curated', 'home-navigation-icon'))
    modes.append(choose)
  }
  if (actions.nearby) {
    const multiplayer = createMenuAction('Multiplayer', 'nearby', actions.nearby)
    multiplayer.prepend(createRaceIcon('nearby', 'home-navigation-icon'))
    modes.append(multiplayer)
  }
  if (modes.childElementCount) play.append(modes)
  const checkpoint = unfinishedCup(state.cupProgress?.checkpoint)
  if (checkpoint && actions.resumeCup) {
    const name = cupDisplayName(cupTrackIds(checkpoint), checkpoint.weeklyId)
    const progress = `${checkpoint.rounds.length}/${cupRoundCount(checkpoint)} races complete`
    const resume = createMenuAction(`Resume ${name} · ${progress}`, 'resume-cup', actions.resumeCup)
    resume.classList.add('home-cup-resume')
    resume.setAttribute('aria-label', `Resume ${name} · ${progress}`)
    resume.replaceChildren(element('span', '', `Resume ${name}`), element('span', 'home-race-again-track', progress))
    play.append(resume)
  }

  const navigationDock = element('nav', 'home-navigation')
  navigationDock.setAttribute('aria-label', 'Main menu')
  const addDestination = (label: string, kind: HomeNavigationIconKind, invoke: () => void) => {
    const control = createMenuAction(label, kind, invoke)
    control.prepend(createHomeNavigationIcon(kind))
    if (kind === 'collection' && state.quests?.racerCards?.some(card => !card.revealed)) {
      control.classList.add('home-collection-unread')
      control.setAttribute('aria-label', 'Collection · New racer cards')
    }
    navigationDock.append(control)
  }
  if (actions.discover) addDestination('Discover', 'discover', actions.discover)
  addDestination('Create', 'editor', actions.edit)
  if (actions.garage) addDestination('Garage', 'garage', actions.garage)
  if (actions.collection) addDestination('Collection', 'collection', actions.collection)
  footer.append(play, navigationDock)
}

function createHeaderIcon(label: string, actionId: string, invoke: () => void, iconPath: string | SVGSVGElement, viewBox = '0 0 24 24'): HTMLButtonElement {
  const action = createMenuAction(label, actionId, invoke)
  action.classList.add('tf-menu-icon-action')
  action.setAttribute('aria-label', label)
  action.title = label
  if (typeof iconPath !== 'string') {
    action.replaceChildren(iconPath)
    return action
  }
  const ns = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(ns, 'svg')
  icon.setAttribute('viewBox', viewBox)
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('fill', 'none')
  icon.setAttribute('stroke', 'currentColor')
  icon.setAttribute('stroke-width', '1.8')
  icon.setAttribute('stroke-linecap', 'round')
  icon.setAttribute('stroke-linejoin', 'round')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', iconPath)
  icon.append(path)
  action.replaceChildren(icon)
  return action
}

function createQuestShortcut(ready: number, open: () => void): HTMLElement {
  const shortcut = element('div', 'home-quest-shortcut')
  const label = ready > 0 ? `Quests · ${ready} reward${ready === 1 ? '' : 's'} ready to redeem` : 'Quests'
  const action = createHeaderIcon(label, 'quests', open, 'M8 21h8 M12 17v4 M7 4h10v7a5 5 0 0 1-10 0V4Z M7 6H3v2a4 4 0 0 0 4 4 M17 6h4v2a4 4 0 0 1-4 4')
  shortcut.append(action)
  if (ready > 0) {
    const badge = element('span', 'home-quest-badge', '!')
    badge.setAttribute('aria-hidden', 'true')
    shortcut.append(badge)
  }
  return shortcut
}

export function updateInboxShortcut(shortcut: HTMLElement, unread: number): void {
  const badge = shortcut.querySelector<HTMLElement>('.inbox-badge')
  const action = shortcut.querySelector<HTMLButtonElement>('[data-action="inbox"]')
  const count = unread >= 8 ? '8+' : String(unread)
  if (badge) {
    badge.hidden = unread === 0
    badge.textContent = count
  }
  const label = unread ? `Inbox · ${count} unread` : 'Inbox'
  action?.setAttribute('aria-label', label)
  if (action) action.title = label
}

export type HomeSyncStatus = 'none' | 'connecting' | 'syncing' | 'synced' | 'error' | 'pending' | 'connected'

const syncPresentation: Record<HomeSyncStatus, { glyph: string; label: string }> = {
  none: { glyph: '', label: 'Options' },
  connecting: { glyph: '↻', label: 'Options · Connecting to cloud' },
  syncing: { glyph: '↻', label: 'Options · Cloud sync in progress' },
  synced: { glyph: '✓', label: 'Options · Cloud synchronized' },
  error: { glyph: '!', label: 'Options · Cloud sync needs attention' },
  pending: { glyph: '…', label: 'Options · Cloud sync pending' },
  connected: { glyph: '•', label: 'Options · Cloud connected' },
}

export function updateOptionsSyncBadge(screen: HTMLElement, status: HomeSyncStatus): void {
  const badge = screen.querySelector<HTMLElement>('.home-sync-badge')
  const action = screen.querySelector<HTMLButtonElement>('[data-action="options"]')
  if (!badge || !action || badge.dataset.status === status) return
  const { glyph, label } = syncPresentation[status]
  badge.dataset.status = status
  badge.hidden = status === 'none'
  badge.textContent = glyph
  action.setAttribute('aria-label', label)
  action.title = label
}
