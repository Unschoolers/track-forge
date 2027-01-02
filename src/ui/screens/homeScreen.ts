import { MAX_UNREAD_COUNT } from '@/domain/progression/inbox'
import { playerSeasonPasses, preferredSeasonPass } from '@/application/progression/playerSeasonPasses'
import { createPassShortcut } from '@/ui/components/passShortcut'
import { createSocialIcon } from '@/ui/components/socialIcon'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { createHomeIdentity } from '@/ui/components/homeIdentity'
import { appendHomeArtworkControls } from './homeArtworkControls'
import { createAvatarSticker } from '@/ui/components/avatarSticker'
import { menuRacer, equippedRacerRank, racerArtwork, setRacerImage } from '@/presentation/racerArtwork'
import type { HomeActions } from './homeActions'
import { appendHomeNavigation } from './homeNavigation'
import type { AppSnapshot } from '@/application/appState'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createMenuLayout } from '@/ui/menu/menuLayout'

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
  let image: HTMLImageElement | undefined
  if (racer) {
    image = createAvatarSticker(racer.artwork, 'home-racer-avatar', state.preferences.avatarPlacements?.home)
    setRacerImage(image, racer.artwork, racerArtwork(racer.car))
    media.append(image)
  }
  appendHomeArtworkControls({ screen, stage: media, artwork: trackArt, content, chrome: [header, content, footer], image, state, actions })

  const brand = element('div', 'home-brand')
  const rank = racer && equippedRacerRank(racer.car, state.quests)
  if (rank) {
    const badge = element('span', 'home-rank', `World #${rank}`)
    badge.setAttribute('aria-label', `Racer card · World #${rank}`)
    brand.append(badge)
  }
  content.prepend(brand)
  if (actions.forgePass) {
    const now = Date.now()
    const passes = playerSeasonPasses(state.quests, now)
    const selected = preferredSeasonPass(passes, now)
    const pass = createPassShortcut(selected?.progress, actions.forgePass, true, selected?.season, { passes, readPoster: actions.readPoster })
    brand.after(pass)
  }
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
    shortcut.append(createHeaderIcon('Inbox', 'inbox', actions.inbox, createHomeNavigationIcon('inbox')))
    const badge = element('span', 'home-quest-badge inbox-badge')
    badge.setAttribute('aria-hidden', 'true')
    shortcut.append(badge)
    updateInboxShortcut(shortcut, actions.unreadInbox ?? 0)
    shortcuts.append(shortcut)
  }
  if (actions.friends) shortcuts.append(createFriendsShortcut(actions.friends, actions.pendingFriends ?? 0))
  const optionsShortcut = element('div', 'home-quest-shortcut')
  optionsShortcut.append(createHeaderIcon('Options', 'options', actions.options, createHomeNavigationIcon('options')))
  const syncBadge = element('span', 'home-sync-badge')
  syncBadge.hidden = true
  syncBadge.setAttribute('aria-hidden', 'true')
  optionsShortcut.append(syncBadge)
  shortcuts.append(optionsShortcut)
  if (actions.updates) shortcuts.append(createMenuAction('Update available', 'open-updates', actions.updates))
  header.append(shortcuts)
}

function createHeaderIcon(label: string, actionId: string, invoke: () => void, icon: SVGSVGElement): HTMLButtonElement {
  const action = createMenuAction(label, actionId, invoke)
  action.classList.add('tf-menu-icon-action')
  action.setAttribute('aria-label', label)
  action.title = label
  action.replaceChildren(icon)
  return action
}

function createFriendsShortcut(open: (requests?: true) => void, count: number): HTMLElement {
  const shortcut = element('div', 'home-quest-shortcut')
  shortcut.dataset.friendsShortcut = ''
  const badge = element('span', 'home-quest-badge friends-request-badge')
  badge.setAttribute('aria-hidden', 'true')
  shortcut.append(createHeaderIcon('Friends', 'friends', () => open(badge.hidden ? undefined : true), createSocialIcon('friends')), badge)
  updateFriendsShortcut(shortcut, count)
  return shortcut
}

export function updateFriendsShortcut(shortcut: HTMLElement, count: number): void {
  const badge = shortcut.querySelector<HTMLElement>('.friends-request-badge')
  const action = shortcut.querySelector<HTMLButtonElement>('[data-action="friends"]')
  const display = count >= MAX_UNREAD_COUNT ? `${MAX_UNREAD_COUNT}+` : String(count)
  if (badge) {
    badge.hidden = count === 0
    badge.textContent = display
  }
  const label = count ? `Friends · ${display} request${count === 1 ? '' : 's'}` : 'Friends'
  action?.setAttribute('aria-label', label)
  if (action) action.title = label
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

export function updateHomeBadges(root: HTMLElement, unread: number, pendingFriends: number): void {
  const inbox = root.querySelector<HTMLElement>('[data-inbox-shortcut]')
  if (inbox) updateInboxShortcut(inbox, unread)
  const friends = root.querySelector<HTMLElement>('[data-friends-shortcut]')
  if (friends) updateFriendsShortcut(friends, pendingFriends)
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
