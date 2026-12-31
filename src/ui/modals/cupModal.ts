import { cupTarget } from '@/domain/race/mixedCup'
import { formatRaceMicros } from '@/ui/format'
import { preparationCar, preparationGhost, type PreparationActions } from './racePreparation'
import { GAME_NAME } from '@/domain/gameBrand'
import type { Friend } from '@/domain/progression/friends'
import { DEFAULT_VERIFIED_CUP_RIVAL, type VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { createCupRoundConditions } from '@/ui/components/cupRoundConditions'
import { setLoadingOverlay } from '@/ui/components/loadingOverlay'
import { WEEKLY_CUP_XP, weeklyCupXpEligible } from '@/domain/progression/weeklyCupXp'
import { SEASON_CHAMPIONSHIP } from '@/domain/race/seasonChampionship'
import { createRaceIcon, type RaceIcon } from '@/ui/components/raceIcon'
import { createLeaderboardPodium } from '@/ui/components/leaderboardPodium'
import { createMenuAction } from '@/ui/menu/menuControls'
import { bindVehicleSkin } from '@/ui/components/vehicleSkinPreview'
import { vehicleSkinDefinition, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { racerArtwork, racerPortrait } from '@/presentation/racerArtwork'
import { cupRacerArtwork, cupRacerPortrait } from '@/presentation/cupRacerArtwork'
import type { RacerRef } from '@/domain/contentStudio/racers'
import { cupDisplayName, CURATED_CUP_TRACK_IDS, DEFAULT_CUP_TRACK_IDS, MAX_CUP_ROUNDS, cupLineupForView, cupRoundCount, cupTrackIds, pendingCupPublications, type CupMenuView } from '@/application/race/circuitCup'
import type { CircuitCup } from '@/application/race/circuitCup'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import { championshipSeasonForAccount } from '@/application/progression/cloudCupClient'
import { hasPendingCupFinalization, type RewardIntegrity } from '@/domain/progression/rewards'
import { cupAllowsTuning, isVerifiedCup, MAX_VERIFIED_CUP_RESTARTS, cupDisplayTitle, cupExtraReward, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { AppSnapshot, CupRivalChoice, WeeklyCupPreparation, WeeklyCupReview } from '@/application/appState'
import type { CarId, DifficultyId, Track } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { CUP_DIFFICULTIES, PODIUM_CUP_START, PODIUM_SETTLEMENT_GRACE_MS, isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame, setModalTitle } from './modalFrame'
import { createCupRacerCards } from './cupRacerCards'
import { createTrackOutline, createTrackPreview } from '@/ui/components/trackSummary'
import { appendVerifiedCupActions } from './verifiedCupActions'
import { PLAYER_ATTRIBUTES } from '@/domain/race/playerStatAllocation'
import { TUNING_STAT_LABELS } from '@/ui/components/tuningStatPresentation'
import { cupRivalLabels } from './verifiedCupRivalPicker'
import { savedOfficialCupTuning, type OfficialAttempt } from '@/application/race/officialCupTransport'

export interface CupMenuActions extends PreparationActions {
  readonly close: () => void
  readonly navigate: (view: CupMenuView) => void
  readonly difficulty: (difficulty: DifficultyId) => void
  readonly addTrack: () => void
  readonly loadCurated: () => void
  readonly loadClassic?: () => void
  readonly removeTrack: (index: number) => void
  readonly moveTrack: (index: number, direction: -1 | 1) => void
  readonly start: () => void
  readonly reviewWeekly?: (review: WeeklyCupReview) => void
  readonly accountEpoch?: number | undefined
  readonly garage?: (choice?: CupRivalChoice) => void
  readonly startWeekly?: (week: number, rival?: VerifiedCupRival) => void
  readonly trainRound?: (week: number, revision: string, roundIndex: number, rival?: VerifiedCupRival) => void
  readonly readVerified?: (configuration: WeeklyCupConfiguration) => Promise<OfficialAttempt | null>
  readonly restartVerified?: (week: number, attemptId: string, rival?: VerifiedCupRival) => void
  readonly listRivalFriends?: () => Promise<readonly Friend[]>
  readonly pinnedRival?: AppSnapshot['verifiedCupRival']
  readonly abandonVerified?: (week: number, attemptId: string) => void
  readonly racerCards?: () => void
  readonly resume: () => void
  readonly hostNearby?: () => void
}

function createCupProgress(checkpoint: CircuitCup, resume: () => void): HTMLElement {
  const progress = createUiSurface('section', 'cup-progress-card')
  const count = cupRoundCount(checkpoint)
  const completed = checkpoint.rounds.length
  progress.append(element('span', 'cup-eyebrow', 'In progress'),
    element('h3', 'cup-progress-title', checkpoint.weeklyConfiguration ? cupDisplayTitle(checkpoint.weeklyConfiguration) : cupDisplayName(cupTrackIds(checkpoint), checkpoint.weeklyId)),
    element('p', 'cup-format-note', `Race ${Math.min(checkpoint.index + 1, count)} of ${count} · ${checkpoint.solo ? 'Solo time trial' : capitalize(checkpoint.difficulty)}`))
  const meter = element('div', 'cup-progress-meter')
  meter.setAttribute('aria-label', `${completed} of ${count} races completed`)
  for (let index = 0; index < count; index++) meter.append(element('span', index < completed ? 'complete' : ''))
  progress.append(meter, button('Resume Cup', 'resume-cup', resume, 'button button-primary'))
  return progress
}

type CupRacerPreview = { ref: RacerRef; week: number }

function setCupRacerImage(image: HTMLImageElement, src: string | undefined): void {
  const unavailable = () => {
    image.hidden = true
    image.parentElement?.append(element('span', 'cup-racer-art-unavailable', 'Artwork unavailable'))
  }
  image.addEventListener('error', unavailable, { once: true })
  if (src) image.src = src
  else queueMicrotask(unavailable)
}

function createCupRewardTiers(car: CarId, includeXp: boolean, selected?: CupRacerPreview): HTMLElement {
  const tiers = element('ul', 'cup-reward-tiers')
  for (const [placement, rarity] of [['Top 3', 'Legendary'], ['Top 5%', 'Super Rare'], ['Top 25%', 'Rare'], ['All other finishers', 'Common']] as const) {
    const tier = element('li', '', placement)
    const reward = element('strong', '', includeXp ? `${rarity} · ${WEEKLY_CUP_XP[rarity].toLocaleString('en-US')} XP` : rarity)
    reward.dataset.rarity = rarity
    const portrait = element('img', 'cup-tier-portrait')
    if (selected) setCupRacerImage(portrait, cupRacerPortrait(selected.ref, selected.week, rarity))
    else portrait.src = racerPortrait(car, rarity === 'Legendary' ? 'Legendary' : 'Common')
    portrait.alt = ''
    portrait.loading = 'lazy'
    tier.dataset.rarity = rarity
    tier.prepend(portrait)
    tier.append(reward)
    tiers.append(tier)
  }
  const rules = element('details', 'cup-settlement-rules')
  rules.append(element('summary', '', 'Settlement rules'),
    element('p', 'cup-format-note', 'Results settle five minutes after the event closes. Published finishes are ranked by exact elapsed time; equal times share rank. Cards arrive after settlement and cloud sync.'))
  if (includeXp) rules.append(element('p', 'cup-format-note', `Earn ${WEEKLY_CUP_XP.Common} XP on your first published finish. The displayed totals include that XP; the remaining bonus arrives after settlement. Replays do not grant extra completion XP.`))
  const result = element('div', 'cup-reward-breakdown')
  result.append(tiers, rules)
  return result
}

function createSpecialCupReward(reward: { skinId: VehicleSkinId; topRank: number }): HTMLElement {
  const collectible = vehicleSkinDefinition(reward.skinId)
  const special = createUiSurface('section', 'cup-weekly-reward')
  special.dataset.featuredCar = collectible.car
  const details = element('div', 'cup-reward-copy')
  const skin = element('img', 'cup-racer-preview racer-preview')
  const title = element('h3', 'cup-reward-title')
  bindVehicleSkin(reward.skinId, skin, label => {
    title.textContent = label
    skin.alt = `${label} vehicle skin`
  })
  skin.style.objectFit = 'contain'
  details.append(element('span', 'cup-eyebrow', 'Limited special event'), title, element('p', 'cup-format-note', `Top ${reward.topRank} final standings unlock this permanent ${capitalize(collectible.car)} vehicle skin, in addition to racer cards. Same vehicle stats.`))
  special.append(details, skin)
  return special
}

const titles: Record<CupMenuView, string> = {
  classic: 'Classic Cup', curated: 'Curated Cup', custom: 'Custom Cup',
  weekly: 'Weekly World Cup', leaderboard: 'Leaderboards', nearby: 'Nearby Cup', completed: 'Completed Cups', practice: 'Cup testing', championship: SEASON_CHAMPIONSHIP.title,
}
const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

const eventDeadline = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  timeZone: 'UTC', timeZoneName: 'short',
})

function createEventDeadline(endsAt: number): HTMLElement {
  const deadline = element('time', 'cup-event-date', `Closes ${eventDeadline.format(endsAt)}`)
  deadline.dateTime = new Date(endsAt).toISOString()
  return deadline
}

const SETTLEMENT_NOTICE_MS = 24 * 60 * 60_000

function previousCupSettlement(now: number, selection?: WeeklyCupConfiguration) {
  const earlyStart = selection?.effectiveWindow?.startsAt
  const early = selection !== undefined && earlyStart !== undefined && earlyStart < selection.snapshot.startsAt
  const previousWeek = (early ? selection.snapshot.week : weeklyCupId(now)) - 7
  if (!isWeeklyCupId(previousWeek) || previousWeek < PODIUM_CUP_START) return undefined
  const original = weeklyCup(previousWeek)
  const cup = early ? { ...original, endsAt: earlyStart } : original
  if (now < cup.endsAt || now >= cup.endsAt + SETTLEMENT_NOTICE_MS) return undefined
  return { cup, early, finalizing: now < cup.endsAt + PODIUM_SETTLEMENT_GRACE_MS }
}

/** Only the open Cup menu needs a clock-driven refresh, at actual display boundaries. */
export function nextCupPresentationBoundary(now: number, selection?: WeeklyCupConfiguration): number | undefined {
  const week = weeklyCupId(now)
  if (!isWeeklyCupId(week)) return undefined
  const previous = previousCupSettlement(now, selection)
  if (previous) return previous.cup.endsAt + (previous.finalizing ? PODIUM_SETTLEMENT_GRACE_MS : SETTLEMENT_NOTICE_MS)
  const end = selection?.effectiveWindow?.endsAt ?? selection?.snapshot.endsAt
  return end && end > now ? end : weeklyCup(week).endsAt
}

function appendSettlementNotice(body: HTMLElement, now: number, openCards: (() => void) | undefined, alreadyAwarded: boolean, selection?: WeeklyCupConfiguration): void {
  const previous = previousCupSettlement(now, selection)
  if (!previous || alreadyAwarded) return
  const { cup, finalizing } = previous
  const name = previous.early ? 'Previous Cup' : cup.special ? cup.title : `${capitalize(cup.car)} Cup`
  const notice = createUiSurface('section', 'cup-progress-card cup-settlement-notice')
  notice.setAttribute('role', 'status')
  const copy = element('div', 'cup-settlement-copy')
  copy.append(element('span', 'cup-eyebrow', `${name} ended`),
    element('h3', 'cup-progress-title', finalizing ? 'Finalizing results' : 'Check your Cup reward'),
    element('p', 'cup-format-note', finalizing
      ? 'Eligible published finishes earn a card after settlement and cloud sync.'
      : 'If you published an eligible finish, check Racer Cards.'))
  notice.append(copy)
  if (!finalizing && openCards) notice.append(createMenuAction('Check racer cards', 'cup-check-settlement', openCards))
  body.append(notice)
}

function cupIcon(icon: RaceIcon): SVGSVGElement {
  return createRaceIcon(icon, 'cup-icon')
}

function cupMenuView(state: AppSnapshot): CupMenuView | undefined {
  if (state.overlay.type !== 'cup') return undefined
  return state.overlay.view ?? (state.overlay.returnTo === 'nearby' ? 'nearby' : undefined)
}

function activeMenu(candidate: AppSnapshot['weeklyCupMenu'], now: number, nominal: number) {
  if (candidate?.status === 'ready') {
    const window = candidate.configuration.effectiveWindow ?? candidate.configuration.snapshot
    return now >= window.startsAt && now < window.endsAt ? candidate : undefined
  }
  return candidate?.week === nominal ? candidate : undefined
}

function cupMenuContent(state: AppSnapshot, rewards?: CupRewardContext) {
  const view = cupMenuView(state)
  const now = Date.now()
  const nominal = weeklyCupId(now)
  const menu = activeMenu(state.weeklyCupMenu, now, nominal)
  const verified = menu?.status === 'ready' ? menu : undefined
  const weekId = verified?.week ?? nominal
  const weekly = verified ? { ...verified.configuration.snapshot, ...verified.configuration.effectiveWindow, title: cupDisplayTitle(verified.configuration) } :
    (!menu && isWeeklyCupId(weekId) ? weeklyCup(weekId) : undefined)
  const extraReward = verified ? cupExtraReward(verified.configuration) : weekly?.extraReward
  const tracks = [...(verified?.courses ?? []), ...OFFICIAL_COURSES.map(({ track }) => track), ...state.tracks]
  const season = view === 'championship' ? championshipSeasonForAccount(rewards?.account) : undefined
  const title = season ? `${season.title} Championship` : view === 'weekly' && weekly ? weekly.title : view ? titles[view] : 'Championship'
  return { view, now, weekId, menu, weekly, extraReward, tracks, title }
}

type CupRewardContext = { account: CloudAccount | null; rememberedOwner?: string | undefined; integrity?: RewardIntegrity | null | undefined; reconnectRequired?: boolean | undefined }

type CupModalContext = ReturnType<typeof cupMenuContent> & {
  frame: ReturnType<typeof createModalFrame>
  state: AppSnapshot
  actions: CupMenuActions
  preparation: WeeklyCupPreparation | undefined
  rewardContext: CupRewardContext | undefined
  customLineup: readonly string[]
  checkpoint: CircuitCup | null | undefined
  findTrack: (id: string) => Track | undefined
  preview: (id: string | undefined, variant?: 'icon' | 'preview') => SVGSVGElement | undefined
  racerPreview: (car: CarId, week: number, racer?: RacerRef) => void
  destination: (target: CupMenuView, description: string, ids?: readonly string[]) => HTMLButtonElement
}

type CupDetailContext = CupModalContext & {
  view: CupMenuView
  hosting: boolean
  editable: boolean
  lineup: readonly string[]
  connected: boolean
  choice: CupRivalChoice
}

function currentPreparation(state: AppSnapshot, content: ReturnType<typeof cupMenuContent>, owner?: string, epoch?: number) {
  const pending = state.overlay.type === 'cup' ? state.overlay.preparation : undefined
  if (!pending || content.view !== 'weekly' || content.menu?.status !== 'ready') return
  if (pending.owner !== owner || pending.epoch !== epoch || pending.week !== content.weekId ||
      pending.revision !== content.menu.configuration.revision) return
  return pending
}

export function createCupModal(state: AppSnapshot, actions: CupMenuActions, geometry?: TrackGeometryService, rewardContext?: CupRewardContext): HTMLElement {
  const content = cupMenuContent(state, rewardContext)
  const { view, weekly, tracks } = content
  const preparation = currentPreparation(state, content, rewardContext?.account?.userId, actions.accountEpoch)
  const title = preparation ? 'Cup setup' : content.title
  const frame = createModalFrame(title, '', () => navigation.back(), 'cup-modal')
  const navigation = createCupPreviewNavigation(frame, title, actions.close)
  frame.overlay.dataset.modal = 'cup'
  frame.overlay.dataset.cupView = view ?? 'hub'
  if (preparation) frame.overlay.dataset.cupStep = 'prepare'
  if (view === 'weekly' && weekly) frame.overlay.dataset.featuredCar = weekly.car
  frame.header.querySelector('.modal-subtitle')?.remove()
  const customLineup = state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
  const findTrack = (id: string): Track | undefined => tracks.find(track => track.id === id)
  const checkpoint = state.cupProgress?.checkpoint
  const preview: CupModalContext['preview'] = (id, variant = 'preview') => {
    const track = id ? findTrack(id) : undefined
    if (!track || !geometry) return undefined
    const path = geometry.get(track).path
    if (variant === 'preview') return createTrackPreview(path, track.points[0], track.environmentId)
    const icon = createTrackOutline(path)
    icon.classList.add('cup-icon')
    return icon
  }
  const destination = createCupDestination(actions, preview)
  const context: CupModalContext = { ...content, frame, state, preparation, actions, rewardContext, customLineup, checkpoint, findTrack, preview, destination, racerPreview: navigation.open }
  return renderCupMenu(context)
}

function renderCupMenu(context: CupModalContext): HTMLElement {
  const { view, frame } = context
  if (!view) return appendCupDestinations(context)
  if (view === 'leaderboard' || view === 'completed' || view === 'practice' || view === 'championship') return frame.overlay
  return renderCupPreparation(context, view)
}

function initialRival(preparation: WeeklyCupPreparation | undefined): CupRivalChoice {
  if (preparation) return { rival: preparation.rival, rivalName: preparation.rivalName }
  return { rival: DEFAULT_VERIFIED_CUP_RIVAL, rivalName: cupRivalLabels[DEFAULT_VERIFIED_CUP_RIVAL.kind] }
}

function renderCupPreparation(context: CupModalContext, view: CupDetailContext['view']): HTMLElement {
  const { frame, weekly, customLineup, rewardContext } = context
  const hosting = view === 'nearby'
  const detail: CupDetailContext = {
    ...context, view, hosting, editable: view === 'custom' || hosting,
    lineup: view === 'weekly' ? weekly?.trackIds ?? [] : cupLineupForView(view, customLineup),
    connected: Boolean(rewardContext?.account && !rewardContext.reconnectRequired),
    choice: initialRival(context.preparation),
  }
  appendWeeklyStatus(detail)
  if (view === 'weekly' && weekly) appendWeeklyPreparation(detail, weekly)
  else {
    appendCupRules(detail)
    appendTrackLineup(detail)
  }
  appendStartControls(detail)
  return frame.overlay
}


function createCupPreviewNavigation(frame: ReturnType<typeof createModalFrame>, title: string, close: () => void) {
  let previous: { body: Node[]; footer: Node[]; scroll: number } | undefined
  function back() {
    if (!previous) { close(); return }
    const saved = previous
    previous = undefined
    frame.overlay.classList.remove('cup-viewing-cards')
    frame.body.replaceChildren(...saved.body)
    frame.footer.replaceChildren(...saved.footer)
    setModalTitle(frame, title)
    frame.body.scrollTop = saved.scroll
    frame.body.querySelector<HTMLButtonElement>('[data-action="cup-racer-cards"]')?.focus({ preventScroll: true })
  }
  function open(car: CarId, week: number, racer?: RacerRef) {
    if (previous) return
    frame.overlay.classList.add('cup-viewing-cards')
    previous = { body: [...frame.body.childNodes], footer: [...frame.footer.childNodes], scroll: frame.body.scrollTop }
    setModalTitle(frame, racer ? `${racer.label} cards` : `${capitalize(car)} racer cards`)
    frame.body.replaceChildren(createCupRacerCards(car, week, racer))
    frame.footer.replaceChildren()
    frame.header.querySelector<HTMLButtonElement>('.modal-back')?.focus({ preventScroll: true })
  }
  frame.overlay.addEventListener('keydown', event => {
    if (previous && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      back()
    }
  })
  return { open, back }
}

function createCupDestination(actions: CupMenuActions, preview: CupModalContext['preview']): CupModalContext['destination'] {
  function destination(target: CupMenuView, description: string, ids?: readonly string[]): HTMLButtonElement {
    const control = button('', `cup-select-${target}`, () => actions.navigate(target), 'cup-destination')
    const art = element('span', 'cup-destination-art')
    art.setAttribute('aria-hidden', 'true')
    const route = preview(ids?.[0], 'icon')
    art.append(route ?? cupIcon(target === 'practice' ? 'classic' : target === 'championship' ? 'weekly' : target))
    const copy = element('span', 'cup-destination-copy')
    copy.append(element('strong', '', titles[target]), element('small', '', description))
    const arrow = element('span', 'cup-chevron', '›')
    arrow.setAttribute('aria-hidden', 'true')
    control.append(art, copy, arrow)
    return control
  }
  return destination
}

function appendPendingCupSettlement(body: HTMLElement, integrity: RewardIntegrity | null | undefined): boolean {
  if (!hasPendingCupFinalization(integrity?.cupFinalization)) return false
  const notice = createUiSurface('section', 'cup-progress-card cup-settlement-notice')
  notice.setAttribute('role', 'status')
  const copy = element('div', 'cup-settlement-copy')
  copy.append(element('span', 'cup-eyebrow', 'Previous Cups'),
    element('h3', 'cup-progress-title', 'Cup rewards pending'),
    element('p', 'cup-format-note', 'Standings are being finalized or more rewards remain to be checked. This does not block entry into the current Cup.'))
  notice.append(copy)
  body.append(notice)
  return true
}

function appendRecentSettlement(context: CupModalContext): void {
  const { frame, rewardContext, weekId, now, actions, menu } = context
  if (appendPendingCupSettlement(frame.body, rewardContext?.integrity)) return
  const awarded = Boolean(rewardContext?.account?.progress?.racerCards?.some(card => card.week === weekId - 7))
  appendSettlementNotice(frame.body, now, actions.racerCards, awarded, menu?.status === 'ready' ? menu.configuration : undefined)
}

function selectedCupRacer(context: CupModalContext): CupRacerPreview | undefined {
  const configuration = context.menu?.status === 'ready' ? context.menu.configuration : undefined
  return configuration?.racerReward ? { ref: configuration.racerReward, week: configuration.snapshot.week } : undefined
}

function appendFeaturedArt(art: HTMLElement, context: CupModalContext, prize: HTMLElement): void {
  const { weekly, extraReward } = context
  if (!weekly) return
  const selected = selectedCupRacer(context)
  if (selected || weekly.special || weekly.week >= PODIUM_CUP_START) {
    const card = element('img', 'cup-featured-racer')
    if (selected) {
      art.classList.add('cup-featured-custom-racer')
      setCupRacerImage(card, cupRacerArtwork(selected.ref, selected.week, 'Common'))
    } else card.src = racerArtwork(weekly.car)
    card.alt = selected ? `${selected.ref.label} racer card` : `${capitalize(weekly.car)} racer card`
    art.append(card)
  } else if (!extraReward) art.append(cupIcon('weekly'))
  if (extraReward) {
    const skin = element('img', 'cup-featured-skin-preview')
    bindVehicleSkin(extraReward.skinId, skin, label => {
      skin.alt = `${label} vehicle skin`
      prize.textContent = `${selected?.ref.label ?? 'Racer'} cards · Exclusive ${label} · Top ${extraReward.topRank}`
    })
    art.append(skin)
  }
}

function isMixedMenu(menu: CupModalContext['menu']) {
  return menu?.status === 'ready' && !!menu.configuration.snapshot.calibration
}

function appendFeaturedCup(context: CupModalContext): void {
  const { frame, weekly, menu, actions } = context
  if (menu?.status === 'loading') setLoadingOverlay(frame.overlay, 'Loading Weekly Cup…')
  if (menu?.status === 'unavailable') {
    const status = createUiSurface('section', 'cup-progress-card')
    status.setAttribute('role', 'status')
    status.append(element('p', 'cup-format-note', 'Weekly Cup unavailable. Reopen Championship to retry.'))
    frame.body.append(status)
  }
  if (weekly && actions.startWeekly) {
    const featured = button('', 'cup-select-weekly', () => actions.navigate('weekly'), 'cup-featured')
    featured.dataset.featuredCar = weekly.car
    featured.dataset.week = String(weekly.week)
    const copy = element('span', 'cup-featured-copy')
    copy.append(element('span', 'cup-eyebrow', weekly.special ? 'Special event' : 'Featured event'),
      element('strong', 'cup-featured-title', weekly.title), createWeeklyRank())
    const details = element('span', 'cup-featured-details')
    const selected = selectedCupRacer(context)
    const prize = element('span', 'cup-featured-prize', selected ? `${selected.ref.label} cards · Top 3 Legendary` :
      weekly.week >= PODIUM_CUP_START ? 'Racer cards · Top 3 Legendary' : 'Racer cards next week')
    const format = isMixedMenu(menu)
      ? `${weekly.trackIds.length} scored rounds` : `${weekly.trackIds.length} solo time trials`
    details.append(
      element('span', 'cup-format-note', `${capitalize(weekly.car)} only · ${format} · Global competition`),
      createEventDeadline(weekly.endsAt),
      prize)
    const art = element('span', 'cup-featured-art')
    appendFeaturedArt(art, context, prize)
    const enter = element('span', 'cup-featured-enter', 'Prepare to race')
    enter.append(element('span', 'cup-chevron', '›'))
    featured.append(copy, art, details, enter)
    const spotlight = createUiSurface('section', 'cup-hub-featured', 'artwork')
    spotlight.dataset.featuredCar = weekly.car
    spotlight.append(featured, createHeroPodium(actions.navigate))
    frame.body.append(spotlight)
  }
}

function createHeroPodium(navigate: CupMenuActions['navigate']): HTMLElement {
  const { section, podium } = createLeaderboardPodium({ title: 'Current leaders', action: 'cup-select-leaderboard',
    actionLabel: titles.leaderboard, openLeaderboard: () => navigate('leaderboard') })
  podium.dataset.cupHeroPodium = ''
  return section
}

function createCupModes({ actions, destination, customLineup }: CupModalContext) {
  const secondary = createUiSurface('section', 'cup-secondary-modes', 'dense')
  secondary.append(element('h3', 'cup-lineup-heading', 'Championship modes'))
  const choices = element('div', 'cup-destination-list cup-mode-grid')
  choices.append(destination('classic', `${DEFAULT_CUP_TRACK_IDS.length} time trials`, DEFAULT_CUP_TRACK_IDS),
    destination('curated', `${CURATED_CUP_TRACK_IDS.length} time trials`, CURATED_CUP_TRACK_IDS),
    destination('custom', `${customLineup.length} tracks · Build your own`))
  if (actions.hostNearby) choices.append(destination('nearby', 'Race with friends'))
  secondary.append(choices)
  return { secondary, choices }
}

function appendCupLinks({ frame, destination, state, now }: CupModalContext, secondary: HTMLElement, pending: number) {
  const completed = state.cupProgress?.lastCompleted
  const links = element('div', 'cup-destination-list cup-utility-list')
  const spotlight = frame.body.querySelector('.cup-hub-featured')
  if (!spotlight) links.append(destination('leaderboard', 'Global standings'))
  if (now >= SEASON_CHAMPIONSHIP.startsAt) links.append(destination('championship', 'Season standings'))
  if (completed && !pending) links.append(destination('completed', state.cupProgress?.lastCompletedPublished ? 'Latest result · Published' : 'Latest result · Saved locally'))
  if (links.childElementCount) secondary.append(links)
  if (state.cupProgress?.bestPlacement) secondary.append(element('p', 'cup-format-note', `Best local placement: ${state.cupProgress.bestPlacement}`))
  return spotlight
}

function appendCupDestinations(context: CupModalContext): HTMLElement {
  const { frame, checkpoint, actions, state, destination } = context
  if (checkpoint) frame.body.append(createCupProgress(checkpoint, actions.resume))
  const pending = pendingCupPublications(state.cupProgress).length
  appendFeaturedCup(context)
  appendRecentSettlement(context)
  if (pending) frame.body.append(destination('completed', `${pending} pending publication${pending === 1 ? '' : 's'}`))
  const { secondary, choices } = createCupModes(context)
  const spotlight = appendCupLinks(context, secondary, pending)
  frame.body.append(secondary)
  if (spotlight) {
    const more = button('More cups', 'cup-show-modes', () => {
      choices.querySelector('button')?.focus({ preventScroll: true })
      secondary.scrollIntoView({ block: 'start' })
    }, 'button cup-show-modes')
    const chevron = element('span', 'cup-chevron', '›')
    chevron.setAttribute('aria-hidden', 'true')
    more.append(chevron)
    spotlight.append(more)
  }
  return frame.overlay
}

function createWeeklyRank(): HTMLElement {
  const rank = element('span', 'cup-rank-lockup')
  rank.append(element('strong', 'cup-featured-rank', '—'), element('small', 'cup-featured-rank-label', 'World rank'))
  return rank
}

const statNames = { ...TUNING_STAT_LABELS, speed: 'Speed', acceleration: 'Accel.' }

function appendCupReview(context: CupDetailContext, configuration: WeeklyCupConfiguration): void {
  const { frame, actions, state } = context
  const garage = actions.garage && !state.weeklyCupLoading ? () => actions.garage?.(context.choice) : undefined
  const setup = createUiSurface('section', 'cup-review-setup')
  const tuning = savedOfficialCupTuning(configuration, state.preferences.playerBuilds)
  const heading = element('h3', 'cup-lineup-heading', tuning ? 'Race setup' : 'Stock performance')
  heading.append(element('span', 'cup-lineup-count', tuning ? 'Locks at start' : 'Fixed for all rounds'))
  setup.append(heading)
  if (tuning) {
    const stats = element('div', 'cup-review-stats')
    for (const key of PLAYER_ATTRIBUTES) {
      const stat = element('span', '', statNames[key])
      stat.append(element('strong', '', String(tuning.allocation[key])))
      stats.append(stat)
    }
    setup.append(stats)
  }
  appendTrackLineup(context)
  frame.body.append(preparationCar(state, configuration.snapshot.car, garage).element, setup)
  if (actions.showGhost && !configuration.snapshot.calibration) frame.body.append(preparationGhost(state, actions.showGhost))
}

function appendWeeklyPreparation(context: CupDetailContext, weekly: NonNullable<CupDetailContext['weekly']>): void {
  const { frame, actions, menu, state, destination } = context
  if (context.preparation && menu?.status === 'ready') {
    appendCupReview(context, menu.configuration)
    return
  }
  const rules = createUiSurface('section', 'cup-prep-rules', 'dense')
  rules.id = 'cup-prep-rules'
  rules.hidden = true
  const info = button('ⓘ', 'cup-rules', () => {
    rules.hidden = !rules.hidden
    info.setAttribute('aria-expanded', String(!rules.hidden))
    frame.body.scrollTop = 0
  }, 'button tf-menu-icon-action')
  info.setAttribute('aria-label', 'Cup rules and rewards')
  info.setAttribute('aria-controls', rules.id)
  info.setAttribute('aria-expanded', 'false')
  frame.header.append(info)
  const details = { ...context, frame: { ...frame, body: rules } }
  rules.append(createEventDeadline(weekly.endsAt))
  appendWeeklyFacts(details)
  if (actions.trainRound) rules.append(element('p', 'cup-format-note', 'Train on any course without using a Cup attempt. No records or rewards.'))
  appendWeeklyReward(details)
  rules.append(destination('leaderboard', 'Global standings'))
  frame.body.append(rules)
  appendTrackLineup(context)
  const garage = menu?.status === 'ready' && !state.weeklyCupLoading && actions.garage ? () => actions.garage?.() : undefined
  frame.body.append(preparationCar(state, weekly.car, garage).element)
  if (!isVerifiedCup(weekly)) {
    const leader = createUiSurface('div', 'cup-ghost-choice', 'dense')
    leader.append(cupIcon('ghost'), element('strong', '', 'Global leader ghost'))
    frame.body.append(leader)
  }
  if (actions.showGhost && !isMixedMenu(menu)) frame.body.append(preparationGhost(state, actions.showGhost))
}

function cupRacerRewardNote(week: number, selected: boolean): string {
  if (week < PODIUM_CUP_START) return 'Card rewards begin November 30, 2026.'
  return selected ? 'Publish a finish to earn a card. Top 3 unlock the Legendary card and matching avatar.' :
    'Publish a finish to earn a card. Top 3 unlock the alternate-pose Legendary racer, also equippable as your avatar.'
}

function appendWeeklyReward(context: CupDetailContext): void {
  const { frame, view, weekly, rewardContext, actions, extraReward } = context
  if (view !== 'weekly' || !weekly) return
  const selected = selectedCupRacer(context)
  const reward = createUiSurface('section', 'cup-weekly-reward cup-collectible-reward', 'artwork')
  reward.dataset.featuredCar = weekly.car
  const unread = rewardContext?.account?.progress?.racerCards?.filter(card => !card.revealed).length ?? 0
  const copy = element('div', 'cup-reward-copy')
  const portrait = element('img', 'cup-racer-preview racer-preview')
  if (selected) setCupRacerImage(portrait, cupRacerArtwork(selected.ref, selected.week, 'Legendary'))
  else portrait.src = racerArtwork(weekly.car, 'Legendary')
  portrait.alt = `${selected?.ref.label ?? capitalize(weekly.car)} racer card`
  copy.append(element('span', 'cup-eyebrow', selected ? 'Racer cards' : 'Season 1 cards'),
    element('h3', 'cup-reward-title', selected?.ref.label ?? `${capitalize(weekly.car)} World Cup racer`),
    element('p', 'cup-format-note', cupRacerRewardNote(weekly.week, Boolean(selected))))
  reward.append(copy)
  if (weekly.week >= PODIUM_CUP_START) {
    reward.append(portrait, createCupRewardTiers(weekly.car, weeklyCupXpEligible(weekly.week), selected))
    reward.append(createMenuAction('View racer cards', 'cup-racer-cards', () => context.racerPreview(weekly.car, weekly.week, selected?.ref)))
    if (unread && actions.racerCards) reward.append(createMenuAction(`Reveal earned cards · ${unread}`, 'cup-earned-racer-cards', actions.racerCards))
  }
  if (extraReward) frame.body.append(createSpecialCupReward(extraReward))
  frame.body.append(reward)
}

function appendWeeklyStatus(context: CupDetailContext): void {
  const { frame, view, menu, actions } = context
  if (view !== 'weekly') return
  if (menu?.status === 'loading' || (menu?.status === 'ready' && menu.courseStatus === 'loading')) {
    setLoadingOverlay(frame.overlay, 'Loading official Cup courses…')
  }
  if (menu?.status === 'unavailable' || (menu?.status === 'ready' && menu.courseStatus === 'unavailable')) {
    frame.body.append(element('p', 'cup-format-note', 'Weekly Cup unavailable. Retry the download.'),
      button('Retry Cup download', 'retry-weekly-cup', () => actions.navigate('weekly'), 'button'))
  }
}

function appendWeeklyFacts(context: CupDetailContext): void {
  const { frame, weekly, lineup } = context
  const facts = createUiSurface('div', 'cup-weekly-facts')
  const fact = (icon: RaceIcon, label: string, detail: string) => {
    const item = element('div', 'cup-weekly-fact')
    item.append(cupIcon(icon), element('strong', '', label), element('small', '', detail))
    return item
  }
  const snapshot = context.menu?.status === 'ready' ? context.menu.configuration.snapshot : undefined
  const verified = isVerifiedCup(snapshot)
  const roundRule = verified ? `${MAX_VERIFIED_CUP_RESTARTS} retries per run` : 'One run each'
  const carRule = cupAllowsTuning(snapshot) ? 'Garage tuning locked per run' : verified ? 'Stock performance' : 'Garage tuning allowed'
  facts.append(fact('car', weekly ? `${capitalize(weekly.car)} only` : 'Unavailable', weekly ? carRule : 'No weekly event'),
    fact('classic', `${lineup.length} rounds`, roundRule), snapshot?.calibration ? fact('timer', 'Cup points', 'Equal per round') : fact('timer', 'Time trial', 'Solo'))
  frame.body.append(facts, element('p', 'cup-format-note cup-weekly-rule', snapshot?.calibration
    ? 'Match a target for 500 Cup points. Beat it for more. Every round counts equally. Highest total wins.'
    : 'Fastest combined time wins.'))
}

function appendCupRules(context: CupDetailContext): void {
  const { frame, view, hosting, state, actions } = context
  if (view === 'weekly') {
    appendWeeklyFacts(context)
  } else if (view === 'classic' || view === 'curated') {
    const heading = element('h3', 'cup-lineup-heading', 'Time trial')
    heading.append(element('span', 'cup-lineup-count', `Stock ${capitalize(state.preferences.car)} car`))
    frame.body.append(heading, element('p', 'cup-format-note',
      'Fastest combined time wins. Race the world leader’s ghost or your personal best. If neither is available, race solo.'))
  } else if (!hosting) {
    const heading = element('h3', 'cup-lineup-heading', 'Difficulty')
    heading.append(element('span', 'cup-lineup-count', `Stock ${capitalize(state.preferences.car)} car`))
    const difficulties = element('div', 'cup-difficulty')
    difficulties.setAttribute('role', 'group')
    difficulties.setAttribute('aria-label', 'Cup race difficulty')
    for (const difficulty of CUP_DIFFICULTIES) {
      const selected = difficulty === state.preferences.difficulty
      const choice = button(capitalize(difficulty), `cup-difficulty-${difficulty}`, () => actions.difficulty(difficulty), `setup-choice${selected ? ' active' : ''}`)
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

function cupTrackActions(actions: CupDetailContext['actions'], trackName: string, index: number, count: number) {
  const controls = element('div', 'cup-track-actions')
  const up = button('↑', `cup-up-${index}`, () => actions.moveTrack(index, -1), 'track-mini-button')
  up.setAttribute('aria-label', `Move ${trackName} up`)
  up.disabled = index === 0
  const down = button('↓', `cup-down-${index}`, () => actions.moveTrack(index, 1), 'track-mini-button')
  down.setAttribute('aria-label', `Move ${trackName} down`)
  down.disabled = index === count - 1
  const remove = button('×', `cup-remove-${index}`, () => actions.removeTrack(index), 'track-mini-button')
  remove.setAttribute('aria-label', `Remove ${trackName}`)
  controls.append(up, down, remove)
  return controls
}

type ReadyWeeklyMenu = Extract<NonNullable<AppSnapshot['weeklyCupMenu']>, { status: 'ready' }>

function appendTrainingAction(row: HTMLElement, context: CupDetailContext, menu: ReadyWeeklyMenu, index: number, id: string): void {
  const train = context.actions.trainRound
  if (!train) return
  // Only the authoritative downloaded course or an immutable bundled course is
  // eligible; an editable local track with the same ID is not a training course.
  const course = menu.courses.find(track => track.id === id) ?? OFFICIAL_COURSES.find(({ track }) => track.id === id)?.track
  const { snapshot: { week }, revision } = menu.configuration
  const control = createMenuAction('Train', `train-cup-round-${index}`,
    () => train(week, revision, index, context.choice.rival))
  control.classList.add('cup-train-round')
  control.setAttribute('aria-label', `Train round ${index + 1}${course ? `: ${course.name}` : ''}`)
  control.disabled = !course || Boolean(context.state.weeklyCupLoading)
  row.append(control)
}

function createCupTrackRow(context: CupDetailContext, id: string, index: number, readyMenu?: ReadyWeeklyMenu): HTMLElement {
  const { view, editable, lineup, findTrack, preview, actions } = context
  const track = findTrack(id)
  const weeklyLineup = view === 'weekly'
  const pending = readyMenu?.courseStatus === 'loading'
  const row = element('li', 'cup-track-row')
  const route = preview(id)
  if (route) row.append(route)
  const name = createCupTrackName(track, weeklyLineup, index, pending)
  if (weeklyLineup) {
    const copy = element('div', 'cup-round-copy')
    const target = cupTarget(readyMenu?.configuration.snapshot.calibration, index)
    const label = `Round ${index + 1}${target ? ` · ${capitalize(target.kind)}` : ''}`
    copy.append(element('span', 'cup-round-label', label), name)
    appendCupRoundSettings(copy, readyMenu, index, track)
    row.append(copy)
  } else row.append(name)
  if (editable) row.append(cupTrackActions(actions, track?.name ?? 'track', index, lineup.length))
  if (readyMenu && !context.preparation) appendTrainingAction(row, context, readyMenu, index, id)
  return row
}

function createCupTrackName(track: Track | undefined, weeklyLineup: boolean, index: number, pending: boolean): HTMLElement {
  const prefix = weeklyLineup ? '' : `${index + 1}. `
  const name = element('span', 'cup-track-name', prefix + (track?.name ?? (pending ? 'Loading course…' : 'Missing track')))
  if (!track && !pending) name.classList.add('cup-track-missing')
  return name
}

function appendCupRoundSettings(copy: HTMLElement, menu: ReadyWeeklyMenu | undefined, index: number, track: Track | undefined): void {
  const calibration = cupTarget(menu?.configuration.snapshot.calibration, index)
  if (calibration) {
    const target = calibration.kind === 'race' ? formatRaceMicros(calibration.raceMicros) : `${calibration.driftPoints} pts`
    copy.append(element('span', 'cup-format-note', `Target ${target}`))
  }
  const rounds = menu?.configuration.snapshot.roundSettings
  const settings = track ? cupRoundRaceSettings(rounds, index, track.lighting) : rounds?.[index]
  if (!settings) return
  const conditions = createCupRoundConditions(settings)
  if (calibration?.kind === 'drift') conditions.append(element('span', '', ` · ${calibration.driftSeconds}s limit`))
  copy.append(conditions)
}

function appendTrackLineup(context: CupDetailContext): void {
  const { frame, view, editable, lineup, actions, menu } = context
  const heading = element('h3', 'cup-lineup-heading', 'Track lineup')
  heading.append(element('span', 'cup-lineup-count', editable ? `${lineup.length} of ${MAX_CUP_ROUNDS} rounds` : `${lineup.length} rounds`))
  const list = element('ol', 'cup-track-list')
  list.setAttribute('aria-label', 'Cup track order')
  const weeklyLineup = view === 'weekly'
  const readyMenu = weeklyLineup && menu?.status === 'ready' ? menu : undefined
  if (weeklyLineup) list.classList.add('cup-weekly-lineup')
  lineup.forEach((id, index) => { list.append(createCupTrackRow(context, id, index, readyMenu)) })
  if (!weeklyLineup) frame.body.append(heading)
  if (weeklyLineup) appendWeeklyTrackLineup(context, list)
  else frame.body.append(list)
  if (editable) {
    const add = button('+ Add track', 'cup-add-track', actions.addTrack, 'button')
    add.disabled = lineup.length >= MAX_CUP_ROUNDS
    frame.body.append(add)
  }
}

function appendWeeklyTrackLineup(context: CupDetailContext, list: HTMLElement): void {
  const { frame, connected, state } = context
  const lineupSurface = createUiSurface('div', 'cup-weekly-lineup-surface')
  lineupSurface.append(list)
  frame.body.append(lineupSurface)
  if (!connected) frame.body.append(element('p', 'cup-format-note', `Connect your ${GAME_NAME} account in Profile to enter the Weekly Cup.`))
  if (state.notice) frame.body.append(element('p', 'cup-format-note', state.notice))
}

function appendStartControls(context: CupDetailContext): void {
  const { frame, checkpoint, hosting, view, menu } = context
  if (checkpoint && !hosting) frame.body.append(element('p', 'cup-checkpoint-note', 'Starting a new Cup replaces your unfinished championship.'))
  if (view === 'weekly' && menu?.status === 'ready' && isVerifiedCup(menu.configuration.snapshot)) {
    appendVerifiedControls(context, menu.configuration)
    return
  }
  appendLegacyStartControls(context)
}

function appendLegacyStartControls(context: CupDetailContext): void {
  const { frame, hosting, lineup, findTrack, actions, view, weekly, state, connected } = context
  const ready = lineup.length > 0 && lineup.every(id => Boolean(findTrack(id)))
  const start = hosting && actions.hostNearby
    ? button('Host Nearby Cup', 'host-nearby-cup', actions.hostNearby, 'button button-primary')
    : view === 'weekly' && weekly && actions.startWeekly
      ? button(state.weeklyCupLoading ? 'Loading Cup…' : 'Prepare for Cup', 'prepare-weekly-cup', () => actions.startWeekly?.(weekly.week), 'button button-primary')
      : button('Start Cup', 'start-cup', actions.start, 'button button-primary')
  start.disabled = !ready || (hosting && !actions.hostNearby) || (view === 'weekly' && (!weekly || !actions.startWeekly || !connected || Boolean(state.weeklyCupLoading)))
  frame.footer.append(start)
}

function appendVerifiedControls(context: CupDetailContext, configuration: WeeklyCupConfiguration): void {
  const { frame, actions, connected, state } = context
  const week = configuration.snapshot.week
  const read = actions.readVerified
  appendVerifiedCupActions(frame, {
    enabled: connected && !state.weeklyCupLoading,
    mixed: Boolean(configuration.snapshot.calibration),
    rounds: configuration.snapshot.trackIds.length,
    read: read ? () => read(configuration) : undefined,
    continue: rival => actions.startWeekly?.(week, rival),
    restart: (attemptId, rival) => actions.restartVerified?.(week, attemptId, rival),
    listFriends: actions.listRivalFriends,
    preparation: context.preparation,
    prepare: (attemptId, choice) => actions.reviewWeekly?.({ week, revision: configuration.revision, attemptId, ...choice }),
    rivalSelected: choice => { context.choice = choice },
    pinnedRival: actions.pinnedRival,
    abandon: attemptId => actions.abandonVerified?.(week, attemptId),
  })
}
