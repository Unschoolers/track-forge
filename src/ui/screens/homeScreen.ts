import { createSocialIcon } from '@/ui/components/socialIcon'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { createHomeIdentity } from '@/ui/components/homeIdentity'
import { attachAvatarPlacement } from '@/ui/components/avatarStickerEditor'
import type { AvatarPlacement } from '@/application/avatarPlacement'
import { createAvatarSticker } from '@/ui/components/avatarSticker'
import { menuRacer, equippedRacerRank, racerArtwork, setRacerImage } from '@/presentation/racerArtwork'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { HomeMode } from './homePlay'
import { appendHomeNavigation } from './homeNavigation'
import type { AppSnapshot } from '@/application/appState'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createMenuLayout } from '@/ui/menu/menuLayout'

export interface HomeActions {
  readonly profile?: () => void
  readonly geometry?: TrackGeometryService
  readonly lobby?: { mode?: HomeMode }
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
      place.setAttribute('aria-label', 'Place racer')
      place.title = 'Place racer'
      place.classList.add('tf-menu-icon-action')
      place.replaceChildren(createHomeNavigationIcon('editor'))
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
  content.prepend(brand)
  header.append(createHomeIdentity(state, actions))
  appendHomeShortcuts(header, actions)

  appendHomeNavigation(footer, state, actions)
  return screen
}

function appendHomeShortcuts(header: HTMLElement, actions: HomeActions): void {
  const shortcuts = element('div', 'home-header-actions')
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
  if (actions.friends && (!actions.inbox || actions.guest)) shortcuts.append(createHeaderIcon('Friends', 'friends', actions.friends, createSocialIcon('friends')))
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

const syncLabels: Record<HomeSyncStatus, string> = {
  none: 'Options',
  connecting: 'Options · Connecting to cloud',
  syncing: 'Options · Cloud sync in progress',
  synced: 'Options · Cloud synchronized',
  error: 'Options · Cloud sync needs attention',
  pending: 'Options · Cloud sync pending',
  connected: 'Options · Cloud connected',
}

export function updateOptionsSyncBadge(screen: HTMLElement, status: HomeSyncStatus): void {
  const badge = screen.querySelector<HTMLElement>('.home-sync-badge')
  const action = screen.querySelector<HTMLButtonElement>('[data-action="options"]')
  if (!badge || !action || badge.dataset.status === status) return
  const label = syncLabels[status]
  badge.dataset.status = status
  badge.hidden = status !== 'error'
  badge.textContent = badge.hidden ? '' : '⚠'
  action.setAttribute('aria-label', label)
  action.title = label
}
