import { createMenuAction } from '@/ui/menu/menuControls'
import { VINTAGE_BITMAP_URL } from '@/presentation/vehicleBitmapArt'
import { VEHICLE_SKINS, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { racerArtwork } from '@/presentation/racerArtwork'
import { cupDisplayName, CURATED_CUP_TRACK_IDS, DEFAULT_CUP_TRACK_IDS, MAX_CUP_ROUNDS, cupLineupForView, cupRoundCount, cupTrackIds, pendingCupPublications, type CupMenuView } from '@/application/race/circuitCup'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { RewardIntegrity } from '@/domain/progression/rewards'
import type { AppSnapshot } from '@/application/appState'
import type { DifficultyId, Track } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { CUP_DIFFICULTIES, PODIUM_CUP_START, PODIUM_SETTLEMENT_GRACE_MS, isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'
import { createTrackPreview } from './trackPreview'

export interface CupMenuActions {
  readonly close: () => void
  readonly navigate: (view: CupMenuView) => void
  readonly difficulty: (difficulty: DifficultyId) => void
  readonly addTrack: () => void
  readonly loadCurated: () => void
  readonly loadClassic?: () => void
  readonly removeTrack: (index: number) => void
  readonly moveTrack: (index: number, direction: -1 | 1) => void
  readonly start: () => void
  readonly startWeekly?: (week: number) => void
  readonly racerCards?: () => void
  readonly resume: () => void
  readonly hostNearby?: () => void
}

const skinArtwork: Record<VehicleSkinId, string> = { 'yellow:vintage': VINTAGE_BITMAP_URL }

const titles: Record<CupMenuView, string> = {
  classic: 'Classic Cup', curated: 'Curated Cup', custom: 'Custom Cup',
  weekly: 'Weekly World Cup', leaderboard: 'Leaderboards', nearby: 'Nearby Cup', completed: 'Completed Cups',
}
const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

const SETTLEMENT_NOTICE_MS = 24 * 60 * 60_000

function previousCupSettlement(now: number) {
  const previousWeek = weeklyCupId(now) - 7
  if (!isWeeklyCupId(previousWeek) || previousWeek < PODIUM_CUP_START) return undefined
  const cup = weeklyCup(previousWeek)
  if (now >= cup.endsAt + SETTLEMENT_NOTICE_MS) return undefined
  return { cup, finalizing: now < cup.endsAt + PODIUM_SETTLEMENT_GRACE_MS }
}

/** Only the open Cup menu needs a clock-driven refresh, at actual display boundaries. */
export function nextCupPresentationBoundary(now: number): number | undefined {
  const week = weeklyCupId(now)
  if (!isWeeklyCupId(week)) return undefined
  const previous = previousCupSettlement(now)
  if (previous) return previous.cup.endsAt + (previous.finalizing ? PODIUM_SETTLEMENT_GRACE_MS : SETTLEMENT_NOTICE_MS)
  return weeklyCup(week).endsAt
}

function appendSettlementNotice(body: HTMLElement, now: number, openCards: (() => void) | undefined, alreadyAwarded: boolean): void {
  const previous = previousCupSettlement(now)
  if (!previous || alreadyAwarded) return
  const { cup, finalizing } = previous
  const name = cup.special ? cup.title : capitalize(cup.car) + ' Cup'
  const notice = createUiSurface('section', 'cup-progress-card cup-settlement-notice')
  notice.setAttribute('role', 'status')
  notice.append(element('span', 'cup-eyebrow', name + ' ended'),
    element('h3', 'cup-progress-title', finalizing ? 'Finalizing results' : 'Check your Cup reward'),
    element('p', 'cup-format-note', finalizing
      ? 'Standings settle five minutes after closing. Eligible published finishes earn a racer card after cloud sync.'
      : 'If you published an eligible finish, open Racer Cards while connected to check for your reward.'))
  if (!finalizing && openCards) notice.append(createMenuAction('Check racer cards', 'cup-check-settlement', openCards))
  body.append(notice)
}

const cupIconPaths = {
  classic: 'M4 22V3l3-1 5 3 5-2 3 1v12l-3-1-5 2-5-3-3 1',
  curated: 'M5 4h4v4H5z M15 16h4v4h-4z M7 8v4h10v4',
  custom: 'M12 5v14 M5 12h14',
  weekly: 'M7 3h10v6a5 5 0 0 1-10 0z M7 5H3v3a4 4 0 0 0 4 4 M17 5h4v3a4 4 0 0 1-4 4 M12 14v5 M8 21h8',
  leaderboard: 'M4 20v-7h4v7z M10 20V4h4v16z M16 20v-11h4v11z',
  nearby: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2 20v-2a6 6 0 0 1 12 0v2 M16 5a3 3 0 0 1 0 6 M16 14a5 5 0 0 1 6 5v1',
  completed: 'M3 12a9 9 0 1 0 3-7 M3 4v5h5 M12 7v5l3 2',
  car: 'M3 15v-3l2-2 2-5h10l2 5 2 2v3 M3 15h18v4h-3v-2H6v2H3z M5 10h14',
  timer: 'M9 2h6 M12 2v3 M19 6l2 2 M12 9v5l3 2 M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  ghost: 'M4 20V10a8 8 0 0 1 16 0v10l-4-3-4 3-4-3z M9 10h.01 M15 10h.01',
} as const

function cupIcon(icon: keyof typeof cupIconPaths): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.classList.add('cup-icon')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.7')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', cupIconPaths[icon])
  svg.append(path)
  return svg
}



function cupMenuView(state: AppSnapshot): CupMenuView | undefined {
  if (state.overlay.type !== 'cup') return undefined
  return state.overlay.view ?? (state.overlay.returnTo === 'nearby' ? 'nearby' : undefined)
}

export function createCupModal(state: AppSnapshot, actions: CupMenuActions, geometry?: TrackGeometryService, rewardContext?: { account: CloudAccount | null; rememberedOwner?: string | undefined; integrity?: RewardIntegrity | null | undefined; reconnectRequired?: boolean | undefined }): HTMLElement {
  const view = cupMenuView(state)
  const now = Date.now()
  const weekId = weeklyCupId(now)
  const weekly = isWeeklyCupId(weekId) ? weeklyCup(weekId) : undefined
  const extraReward = weekly?.extraReward
  const frame = createModalFrame(view === 'weekly' && weekly ? weekly.title : view ? titles[view] : 'Championship', '', actions.close, 'cup-modal')
  frame.overlay.dataset.modal = 'cup'
  frame.overlay.dataset.cupView = view ?? 'hub'
  function configureHeader(): void {
    const subtitle = frame.header.querySelector('.modal-subtitle')
    if (subtitle) subtitle.remove()
    if (view) {
      const back = frame.header.querySelector<HTMLButtonElement>('.modal-close')
      if (back) { back.textContent = '‹'; back.setAttribute('aria-label', 'Back') }
    }
  }
  configureHeader()
  const customLineup = state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
  const tracks = [...OFFICIAL_COURSES.map(({ track }) => track), ...state.tracks]
  const findTrack = (id: string): Track | undefined => tracks.find(track => track.id === id)
  const checkpoint = state.cupProgress?.checkpoint
  const preview = (id: string | undefined): SVGSVGElement | undefined => {
    const track = id ? findTrack(id) : undefined
    return track && geometry ? createTrackPreview(geometry.get(track).path, track.points[0], track.environmentId) : undefined
  }
  function destination(target: CupMenuView, description: string, ids?: readonly string[]): HTMLButtonElement {
    const control = button('', 'cup-select-' + target, () => actions.navigate(target), 'cup-destination')
    const art = element('span', 'cup-destination-art')
    art.setAttribute('aria-hidden', 'true')
    const route = preview(ids?.[0])
    art.append(route ?? cupIcon(target))
    const copy = element('span', 'cup-destination-copy')
    copy.append(element('strong', '', titles[target]), element('small', '', description))
    const arrow = element('span', 'cup-chevron', '›')
    arrow.setAttribute('aria-hidden', 'true')
    control.append(art, copy, arrow)
    return control
  }
  function appendRecentSettlement(): void {
    const awarded = Boolean(rewardContext?.account?.progress?.racerCards?.some(card => card.week === weekId - 7))
    appendSettlementNotice(frame.body, now, actions.racerCards, awarded)
  }
  function appendFeaturedCup(): void {
    if (weekly && actions.startWeekly) {
      const featured = button('', 'cup-select-weekly', () => actions.navigate('weekly'), 'cup-featured')
      featured.dataset.featuredCar = weekly.car
      featured.dataset.week = String(weekly.week)
      const copy = element('span', 'cup-featured-copy')
      copy.append(element('span', 'cup-eyebrow', weekly.special ? 'Special event' : 'Featured event'),
        element('strong', 'cup-featured-title', weekly.title),
        element('span', 'cup-format-note', capitalize(weekly.car) + ' only · ' + weekly.trackIds.length + ' solo time trials · Global competition'),
        element('span', 'cup-featured-prize', extraReward ? 'Exclusive ' + VEHICLE_SKINS[extraReward.skinId].label + ' · Top ' + extraReward.topRank : weekly.week >= PODIUM_CUP_START ? 'Racer cards · Top 3 Legendary' : 'Racer cards next week'))
      const art = element('span', 'cup-featured-art')
      art.append(cupIcon('weekly'), element('strong', 'cup-featured-rank', '—'), element('small', 'cup-featured-rank-label', 'World rank'))
      const enter = element('span', 'cup-featured-enter', weekly.special ? 'Enter ' + weekly.title : 'Enter World Cup')
      enter.append(element('span', 'cup-chevron', '›'))
      featured.append(copy, art, enter)
      frame.body.append(featured)
    }
  }
  function appendCupDestinations(): HTMLElement {
    if (checkpoint) {
      const progress = createUiSurface('section', 'cup-progress-card')
      const count = cupRoundCount(checkpoint)
      const completed = checkpoint.rounds.length
      progress.append(element('span', 'cup-eyebrow', 'In progress'),
        element('h3', 'cup-progress-title', cupDisplayName(cupTrackIds(checkpoint), checkpoint.weeklyId)),
        element('p', 'cup-format-note', 'Race ' + Math.min(checkpoint.index + 1, count) + ' of ' + count + ' · ' + (checkpoint.solo ? 'Solo time trial' : capitalize(checkpoint.difficulty))))
      const meter = element('div', 'cup-progress-meter')
      meter.setAttribute('aria-label', completed + ' of ' + count + ' races completed')
      for (let index = 0; index < count; index++) meter.append(element('span', index < completed ? 'complete' : ''))
      progress.append(meter, button('Resume Cup', 'resume-cup', actions.resume, 'button button-primary'))
      frame.body.append(progress)
    }
    const completed = state.cupProgress?.lastCompleted
    const pending = pendingCupPublications(state.cupProgress).length
    appendFeaturedCup()
    appendRecentSettlement()
    if (pending) frame.body.append(destination('completed', pending + ' pending publication' + (pending === 1 ? '' : 's')))
    frame.body.append(element('h3', 'cup-lineup-heading', 'Championship modes'))
    const choices = element('div', 'cup-destination-list cup-mode-grid')
    choices.append(destination('classic', DEFAULT_CUP_TRACK_IDS.length + ' races · Mixed circuits', DEFAULT_CUP_TRACK_IDS),
      destination('curated', CURATED_CUP_TRACK_IDS.length + ' races · Technical challenge', CURATED_CUP_TRACK_IDS),
      destination('custom', customLineup.length + ' tracks · Build your own'))
    if (actions.hostNearby) choices.append(destination('nearby', 'Race with friends'))
    frame.body.append(choices)
    const links = element('div', 'cup-destination-list cup-utility-list')
    links.append(destination('leaderboard', 'Global standings'))
    if (completed && !pending) links.append(destination('completed', state.cupProgress?.lastCompletedPublished ? 'Latest result · Published' : 'Latest result · Saved locally'))
    frame.body.append(links)
    if (state.cupProgress?.bestPlacement) frame.body.append(element('p', 'cup-format-note', 'Best local placement: ' + state.cupProgress.bestPlacement))
    return frame.overlay
  }
  if (!view) return appendCupDestinations()
  // Leaderboard lifecycle and cloud requests remain owned by UiHost.
  if (view === 'leaderboard' || view === 'completed') return frame.overlay

  const hosting = view === 'nearby'
  const editable = view === 'custom' || hosting
  const lineup = view === 'weekly' ? weekly?.trackIds ?? [] : cupLineupForView(view, customLineup)
  function appendWeeklyReward(): void {
  if (view === 'weekly' && weekly) {
    const reward = createUiSurface('section', 'cup-weekly-reward')
    reward.dataset.featuredCar = weekly.car
    const unread = rewardContext?.account?.progress?.racerCards?.filter(card => !card.revealed).length ?? 0
    const closes = new Date(weekly.endsAt).toISOString().slice(0, 10) + ' (00:00 UTC)'
    const copy = element('div', 'cup-reward-copy')
    const dateRange = element('span', 'cup-event-date', new Date(weekly.startsAt).toISOString().slice(0, 10) + ' – ' + new Date(weekly.endsAt - 1).toISOString().slice(0, 10) + ' UTC')
    const portrait = element('img', 'cup-racer-preview racer-preview')
    portrait.src = racerArtwork(weekly.car)
    portrait.alt = capitalize(weekly.car) + ' racer card'
    copy.append(element('span', 'cup-eyebrow', 'Season 1 cards'),
      element('h3', 'cup-reward-title', capitalize(weekly.car) + ' World Cup racer'),
      element('p', 'cup-format-note', weekly.week < PODIUM_CUP_START ? 'Card rewards begin November 30, 2026.' :
        'Publish a finish to earn a card. Top 3 · Legendary. Top 5% · Super Rare. Top 25% · Rare. All other finishers · Common. Results settle five minutes after ' + closes + '.'))
    if (actions.racerCards) copy.append(createMenuAction(unread ? 'Reveal new cards · ' + unread : 'Racer cards', 'cup-racer-cards', actions.racerCards))
    reward.append(dateRange, copy, portrait)
    if (extraReward) {
      const collectible = VEHICLE_SKINS[extraReward.skinId]
      const special = createUiSurface('section', 'cup-weekly-reward')
      special.dataset.featuredCar = collectible.car
      const details = element('div', 'cup-reward-copy')
      const skin = element('img', 'cup-racer-preview racer-preview')
      skin.src = skinArtwork[extraReward.skinId]
      skin.alt = collectible.label + ' vehicle skin'
      skin.style.objectFit = 'contain'
      details.append(element('span', 'cup-eyebrow', 'Limited special event'), element('h3', 'cup-reward-title', collectible.label), element('p', 'cup-format-note', 'Top ' + extraReward.topRank + ' final standings unlock this permanent ' + capitalize(collectible.car) + ' vehicle skin, in addition to racer cards. Same vehicle stats.'))
      special.append(dateRange.cloneNode(true), details, skin)
      frame.body.append(special)
    }
    frame.body.append(reward)
  }
  }
  if (view === 'weekly') appendRecentSettlement()
  appendWeeklyReward()
  const connected = Boolean(rewardContext?.account && !rewardContext.reconnectRequired)
  function appendCupRules(): void {
  if (view === 'weekly') {
    const facts = createUiSurface('div', 'cup-weekly-facts')
    const fact = (icon: keyof typeof cupIconPaths, label: string, detail: string) => {
      const item = element('div', 'cup-weekly-fact')
      item.append(cupIcon(icon), element('strong', '', label), element('small', '', detail))
      return item
    }
    facts.append(fact('car', weekly ? capitalize(weekly.car) + ' only' : 'Unavailable', weekly ? 'Garage tuning allowed' : 'No weekly event'),
      fact('classic', lineup.length + ' rounds', 'One run each'), fact('timer', 'Time trial', 'Solo'))
    frame.body.append(facts, element('p', 'cup-format-note cup-weekly-rule', 'Fastest combined time wins.'))
  } else if (!hosting) {
    const heading = element('h3', 'cup-lineup-heading', 'Difficulty')
    heading.append(element('span', 'cup-lineup-count', 'Stock ' + capitalize(state.preferences.car) + ' car'))
    const difficulties = element('div', 'cup-difficulty')
    difficulties.setAttribute('role', 'group')
    difficulties.setAttribute('aria-label', 'Cup race difficulty')
    for (const difficulty of CUP_DIFFICULTIES) {
      const selected = difficulty === state.preferences.difficulty
      const choice = button(capitalize(difficulty), 'cup-difficulty-' + difficulty, () => actions.difficulty(difficulty), 'setup-choice' + (selected ? ' active' : ''))
      choice.setAttribute('aria-pressed', String(selected))
      difficulties.append(choice)
    }
    frame.body.append(heading, difficulties)
  }

  if (hosting) {
    const presets = element('div', 'cup-difficulty')
    if (actions.loadClassic) presets.append(button('Load Classic', 'cup-load-classic', actions.loadClassic, 'setup-choice'))
    presets.append(button('Load Curated', 'cup-load-curated', actions.loadCurated, 'setup-choice'))
    frame.body.append(presets)
  }
  }
  appendCupRules()
  function appendTrackLineup(): void {
  const heading = element('h3', 'cup-lineup-heading', 'Track lineup')
  heading.append(element('span', 'cup-lineup-count', editable ? lineup.length + ' of ' + MAX_CUP_ROUNDS + ' rounds' : lineup.length + ' rounds'))
  const list = element('ol', 'cup-track-list')
  list.setAttribute('aria-label', 'Cup track order')
  if (view === 'weekly') list.classList.add('cup-weekly-lineup')
  lineup.forEach((id, index) => {
    const track = findTrack(id)
    const row = element('li', 'cup-track-row')
    const route = preview(id)
    if (route) row.append(route)
    if (view === 'weekly') row.prepend(element('span', 'cup-round-label', 'Round ' + (index + 1)))
    const name = element('span', 'cup-track-name', (view === 'weekly' ? '' : (index + 1) + '. ') + (track?.name ?? 'Missing track'))
    if (!track) name.classList.add('cup-track-missing')
    row.append(name)
    if (editable) {
      const controls = element('div', 'cup-track-actions')
      const up = button('↑', 'cup-up-' + index, () => actions.moveTrack(index, -1), 'track-mini-button')
      up.setAttribute('aria-label', 'Move ' + (track?.name ?? 'track') + ' up')
      up.disabled = index === 0
      const down = button('↓', 'cup-down-' + index, () => actions.moveTrack(index, 1), 'track-mini-button')
      down.setAttribute('aria-label', 'Move ' + (track?.name ?? 'track') + ' down')
      down.disabled = index === lineup.length - 1
      const remove = button('×', 'cup-remove-' + index, () => actions.removeTrack(index), 'track-mini-button')
      remove.setAttribute('aria-label', 'Remove ' + (track?.name ?? 'track'))
      controls.append(up, down, remove)
      row.append(controls)
    }
    list.append(row)
  })
  frame.body.append(heading)
  if (view === 'weekly') {
    const lineupSurface = createUiSurface('div', 'cup-weekly-lineup-surface')
    lineupSurface.append(list)
    frame.body.append(lineupSurface)
  } else frame.body.append(list)
  if (view === 'weekly') {
    const ghostLabel = createUiSurface('div', 'cup-ghost-choice', 'dense')
    const copy = element('span', 'cup-ghost-copy')
    copy.append(element('strong', '', 'Global leader ghost'), element('small', '', 'Race the current #1 player. Solo until a leader replay is available.'))
    ghostLabel.append(cupIcon('ghost'), copy)
    frame.body.append(ghostLabel, destination('leaderboard', 'Global standings'))
    if (!connected) frame.body.append(element('p', 'cup-format-note', 'Connect your Google account in Profile to enter the Weekly Cup.'))
    if (state.notice) frame.body.append(element('p', 'cup-format-note', state.notice))
  }
  if (editable) {
    const add = button('+ Add track', 'cup-add-track', actions.addTrack, 'button')
    add.disabled = lineup.length >= MAX_CUP_ROUNDS
    frame.body.append(add)
  }
  }
  appendTrackLineup()
  function appendStartControls(): void {
    if (checkpoint && !hosting) frame.body.append(element('p', 'cup-checkpoint-note', 'Starting a new Cup replaces your unfinished championship.'))
    const ready = lineup.length > 0 && lineup.every(id => Boolean(findTrack(id)))
    const start = hosting && actions.hostNearby
      ? button('Host Nearby Cup', 'host-nearby-cup', actions.hostNearby, 'button button-primary')
      : view === 'weekly' && weekly && actions.startWeekly
        ? button(state.weeklyCupLoading ? 'Downloading leader…' : 'Start Weekly Cup', 'start-weekly-cup', () => actions.startWeekly?.(weekly.week), 'button button-primary')
        : button('Start Cup', 'start-cup', actions.start, 'button button-primary')
    start.disabled = !ready || (hosting && !actions.hostNearby) || (view === 'weekly' && (!weekly || !actions.startWeekly || !connected || Boolean(state.weeklyCupLoading)))
    frame.footer.append(start)
  }
  appendStartControls()
  return frame.overlay
}
