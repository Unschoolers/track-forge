import { racerArtwork } from '@/presentation/racerArtwork'
import { CURATED_CUP_TRACK_IDS, DEFAULT_CUP_TRACK_IDS, MAX_CUP_ROUNDS, cupLineupForView, cupRoundCount, cupTrackIds, pendingCupPublications, type CupMenuView } from '@/application/race/circuitCup'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { RewardIntegrity } from '@/domain/progression/rewards'
import type { AppSnapshot } from '@/application/appState'
import type { DifficultyId, Track } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { CUP_DIFFICULTIES, PODIUM_CUP_START, cupBoardFor, isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { button, element } from '@/ui/dom'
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
  readonly startWeekly?: (week: number, showBestGhost?: boolean) => void
  readonly resume: () => void
  readonly hostNearby?: () => void
}

const titles: Record<CupMenuView, string> = {
  classic: 'Classic Cup', curated: 'Curated Cup', custom: 'Custom Cup',
  weekly: 'Weekly World Cup', leaderboard: 'Leaderboards', nearby: 'Nearby Cup', completed: 'Completed Cups',
}
const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

function cupName(ids: readonly string[], weeklyId?: number): string {
  if (weeklyId !== undefined) return titles.weekly
  const board = cupBoardFor(ids)
  return board === 'classic-v1' ? titles.classic : board === 'curated-v1' ? titles.curated : titles.custom
}

export function createCupModal(state: AppSnapshot, actions: CupMenuActions, geometry?: TrackGeometryService, rewardContext?: { account: CloudAccount | null; rememberedOwner?: string | undefined; integrity?: RewardIntegrity | null | undefined }): HTMLElement {
  const view = state.overlay.type === 'cup' ? state.overlay.view ?? (state.overlay.returnTo === 'nearby' ? 'nearby' : undefined) : undefined
  const frame = createModalFrame(view ? titles[view] : 'Championship', '', actions.close, 'cup-modal')
  frame.overlay.dataset.modal = 'cup'
  frame.overlay.dataset.cupView = view ?? 'hub'
  const subtitle = frame.header.querySelector('.modal-subtitle')
  if (subtitle) subtitle.remove()
  if (view) {
    const back = frame.header.querySelector<HTMLButtonElement>('.modal-close')
    if (back) { back.textContent = '‹'; back.setAttribute('aria-label', 'Back') }
  }
  const customLineup = state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
  const tracks = [...OFFICIAL_COURSES.map(({ track }) => track), ...state.tracks]
  const findTrack = (id: string): Track | undefined => tracks.find(track => track.id === id)
  const checkpoint = state.cupProgress?.checkpoint
  const weekId = weeklyCupId(Date.now())
  const weekly = isWeeklyCupId(weekId) ? weeklyCup(weekId) : undefined
  const preview = (id: string | undefined): SVGSVGElement | undefined => {
    const track = id ? findTrack(id) : undefined
    return track && geometry ? createTrackPreview(geometry.get(track).path, track.points[0], track.environmentId) : undefined
  }
  function destination(target: CupMenuView, description: string, glyph: string, ids?: readonly string[]): HTMLButtonElement {
    const control = button('', 'cup-select-' + target, () => actions.navigate(target), 'cup-destination')
    const art = element('span', 'cup-destination-art')
    art.setAttribute('aria-hidden', 'true')
    const route = preview(ids?.[0])
    art.append(route ?? element('span', 'cup-glyph', glyph))
    const copy = element('span', 'cup-destination-copy')
    copy.append(element('strong', '', titles[target]), element('small', '', description))
    const arrow = element('span', 'cup-chevron', '›')
    arrow.setAttribute('aria-hidden', 'true')
    control.append(art, copy, arrow)
    return control
  }
  if (!view) {
    if (state.cupProgress?.bestPlacement) frame.body.append(element('p', 'cup-format-note', 'Best local placement: ' + state.cupProgress.bestPlacement))
    if (checkpoint) {
      const progress = element('section', 'cup-progress-card')
      const count = cupRoundCount(checkpoint)
      const completed = checkpoint.rounds.length
      progress.append(element('span', 'cup-eyebrow', 'In progress'),
        element('h3', 'cup-progress-title', cupName(cupTrackIds(checkpoint), checkpoint.weeklyId)),
        element('p', 'cup-format-note', 'Race ' + Math.min(checkpoint.index + 1, count) + ' of ' + count + ' · ' + (checkpoint.solo ? 'Solo time trial' : capitalize(checkpoint.difficulty))))
      const meter = element('div', 'cup-progress-meter')
      meter.setAttribute('aria-label', completed + ' of ' + count + ' races completed')
      for (let index = 0; index < count; index++) meter.append(element('span', index < completed ? 'complete' : ''))
      progress.append(meter, button('Resume Cup', 'resume-cup', actions.resume, 'button button-primary'))
      frame.body.append(progress)
    }
    const completed = state.cupProgress?.lastCompleted
    const pending = pendingCupPublications(state.cupProgress).length
    if (completed || pending) frame.body.append(destination('completed', pending ? pending + ' pending publication' + (pending === 1 ? '' : 's') : state.cupProgress?.lastCompletedPublished ? 'Latest result · Published' : 'Latest result · Saved locally', '✓'))
    if (weekly && actions.startWeekly) {
      const featured = destination('weekly', capitalize(weekly.car) + ' only · 3 solo time trials · ' + (weekly.week >= PODIUM_CUP_START ? 'Top 3 racer reward' : 'Podium rewards next week'), '★', weekly.trackIds)
      featured.classList.add('cup-featured')
      featured.dataset.featuredCar = weekly.car
      frame.body.append(featured)
    }
    frame.body.append(element('h3', 'cup-lineup-heading', 'Choose your cup'))
    const choices = element('div', 'cup-destination-list')
    choices.append(destination('classic', DEFAULT_CUP_TRACK_IDS.length + ' races · Mixed circuits', '⚑', DEFAULT_CUP_TRACK_IDS),
      destination('curated', CURATED_CUP_TRACK_IDS.length + ' races · Technical challenge', '⚑', CURATED_CUP_TRACK_IDS),
      destination('custom', customLineup.length + ' tracks · Build your own', '+'))
    frame.body.append(choices)
    const links = element('div', 'cup-destination-list cup-utility-list')
    links.append(destination('leaderboard', 'Global standings', '♜'))
    if (actions.hostNearby) links.append(destination('nearby', 'Race with friends', '↔'))
    frame.body.append(links)
    return frame.overlay
  }
  // Leaderboard lifecycle and cloud requests remain owned by UiHost.
  if (view === 'leaderboard' || view === 'completed') return frame.overlay

  const hosting = view === 'nearby'
  const editable = view === 'custom' || hosting
  const lineup = view === 'weekly' ? weekly?.trackIds ?? [] : cupLineupForView(view, customLineup)
  if (view === 'weekly' && weekly) {
    const reward = element('section', 'cup-weekly-reward')
    reward.dataset.featuredCar = weekly.car
    const owned = rewardContext?.account?.progress?.ownedOutfits.includes(weekly.podiumReward)
    const closes = new Date(weekly.endsAt).toISOString().slice(0, 10) + ' (00:00 UTC)'
    const portrait = element('img', 'cup-racer-preview')
    portrait.src = racerArtwork(weekly.car)
    portrait.alt = capitalize(weekly.car) + ' podium racer'
    reward.append(element('span', 'cup-eyebrow', owned ? 'Already collected' : 'Podium exclusive'),
      portrait, element('strong', '', capitalize(weekly.car) + ' World Cup racer'),
      element('p', 'cup-format-note', owned ? 'Available in Garage → Racers.' :
        weekly.week < PODIUM_CUP_START ? 'Podium rewards begin December 7, 2026.' :
        'Publish a time and finish in the worldwide top 3. Unlocks automatically after ' + closes + '. Exact-time ties share placement.'))
    frame.body.append(reward)
  }
  const ghostChoice = element('input')
  ghostChoice.type = 'checkbox'
  if (view === 'weekly') {
    const ghostLabel = element('label', 'cup-format-note')
    ghostLabel.append(ghostChoice, document.createTextNode(' Show personal-best ghost (if available)'))
    frame.body.append(ghostLabel)
    frame.body.append(element('p', 'cup-format-note', weekly ? 'Solo · ' + capitalize(weekly.car) + ' car only · Garage tuning allowed · Fastest combined time wins.' : 'Weekly Cup unavailable.'))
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
  const heading = element('h3', 'cup-lineup-heading', 'Track lineup')
  heading.append(element('span', 'cup-lineup-count', editable ? lineup.length + ' of ' + MAX_CUP_ROUNDS + ' rounds' : lineup.length + ' rounds'))
  const list = element('ol', 'cup-track-list')
  list.setAttribute('aria-label', 'Cup track order')
  lineup.forEach((id, index) => {
    const track = findTrack(id)
    const row = element('li', 'cup-track-row')
    const route = preview(id)
    if (route) row.append(route)
    const name = element('span', 'cup-track-name', (index + 1) + '. ' + (track?.name ?? 'Missing track'))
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
  frame.body.append(heading, list)
  if (editable) {
    const add = button('+ Add track', 'cup-add-track', actions.addTrack, 'button')
    add.disabled = lineup.length >= MAX_CUP_ROUNDS
    frame.body.append(add)
  }
  if (checkpoint && !hosting) frame.body.append(element('p', 'cup-checkpoint-note', 'Starting a new Cup replaces your unfinished championship.'))
  const ready = lineup.length > 0 && lineup.every(id => Boolean(findTrack(id)))
  const start = hosting && actions.hostNearby
    ? button('Host Nearby Cup', 'host-nearby-cup', actions.hostNearby, 'button button-primary')
    : view === 'weekly' && weekly && actions.startWeekly
      ? button('Start Weekly Cup', 'start-weekly-cup', () => actions.startWeekly?.(weekly.week, ghostChoice.checked), 'button button-primary')
      : button('Start Cup', 'start-cup', actions.start, 'button button-primary')
  start.disabled = !ready || (hosting && !actions.hostNearby) || (view === 'weekly' && (!weekly || !actions.startWeekly))
  frame.footer.append(start)
  return frame.overlay
}
