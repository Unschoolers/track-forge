import { PASS_NAME } from '@/domain/gameBrand'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { paintRarity, paintOwner, PAINT_COLORS } from '@/domain/progression/carPaint'
import { FORGE_DAILY_QUESTS, forgeLevel, isForgeActive } from '@/domain/progression/forgePass'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createRewardProgress, createRewardStatus } from '@/ui/components/rewardRow'
import { questFeaturedPaintCar, type QuestSnapshot } from '@/application/progression/questService'
import { appendFeaturedGoal, questLabel } from '@/ui/components/featuredQuestGoals'
import { questClaimed, questCount, QUEST_BONUS_TARGET, claimableRewards, completedQuests, isRewardComplete, pendingQuestRewards, rewardCans, QUEST_OBJECTIVES, QUEST_RULES, type QuestClaim, type QuestPeriod, type QuestProgress, type QuestReward } from '@/domain/progression/quests'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { activeWeeklyCup } from '@/application/race/weeklyCupMenuCache'
import { CLAIM_GRACE_MS, eventEndsAt, type LiveEventProgress } from '@/domain/progression/liveChallenge'

const questIcons = { drift: 'drift', arcade: 'arcade', build: 'curated', finish: 'classic', win: 'weekly', multiplayer: 'nearby', ghost: 'ghost' } as const

function rewardControl(progress: QuestProgress, period: QuestPeriod, reward: QuestReward, claim: (request: QuestClaim) => void): HTMLElement {
  const cans = rewardCans(period, reward)
  const claimed = questClaimed(progress, reward)
  const ready = !claimed && isRewardComplete(progress, period, reward)
  const label = reward === 'bonus' ? 'Completion bonus' : questLabel(reward, period, progress.id)
  const control = ready
    ? createMenuAction('', `claim-${period}-${reward}`, () => claim({ period, periodId: progress.id, reward }), 'primary')
    : element('span', 'quest-reward-status')
  control.classList.add('quest-reward')
  control.dataset.rewardState = claimed ? 'redeemed' : ready ? 'ready' : 'locked'
  control.append(createRewardStatus(cans, claimed ? 'earned' : ready ? 'claimable' : 'locked'))
  if (ready) {
    control.setAttribute('aria-label', `Redeem ${cans} paint ${cans === 1 ? 'can' : 'cans'} — ${period} ${label}`)
    control.append(element('span', 'quest-reward-caption', 'Redeem'))
  } else {
    control.append(element('span', 'quest-reward-caption', claimed ? 'Redeemed' : 'Locked'))
  }
  return control
}

function preferredQuestPeriod(daily: number, weekly: number): QuestPeriod {
  return daily === 0 && weekly > 0 ? 'weekly' : 'daily'
}

const QUEST_PERIOD_VIEW = {
  daily: { label: 'Daily', title: 'Daily quests', days: 1 },
  weekly: { label: 'Weekly', title: 'Weekly quests', days: 7 },
} as const

interface QuestModalOptions {
  readonly now?: number | undefined
  readonly selected?: QuestPeriod | undefined
  readonly select?: ((period: QuestPeriod) => void) | undefined
  readonly claimAll?: ((requests: readonly QuestClaim[], period: QuestPeriod) => void) | undefined
  readonly reconnect?: (() => void) | undefined
  readonly onClaimEvent?: ((eventId: string) => void) | undefined
  readonly rehearsal?: boolean | undefined
}

function createUnavailableQuestView(frame: ReturnType<typeof createModalFrame>, error: string | null, reconnect?: () => void): HTMLElement {
  const status = element('p', 'quest-sync-status quest-sync-status--error')
  status.setAttribute('role', 'alert')
  status.append(element('strong', undefined, 'Quest sync unavailable'), element('span', undefined, error ?? 'Cloud inventory is unavailable.'))
  frame.body.append(status)
  if (reconnect) frame.body.append(createMenuAction('Reconnect account', 'quest-reconnect', reconnect, 'primary'))
  return frame.overlay
}

function createWeeklyFeature(snapshot: QuestSnapshot): HTMLElement {
  const featured = questFeaturedPaintCar(snapshot)
  if (featured === null) {
    const panel = createUiSurface('section', 'quest-weekly-feature', 'dense')
    panel.setAttribute('aria-label', 'Weekly paint boost')
    panel.append(element('p', 'modal-subtitle', 'Weekly paint boost unavailable. Refresh cloud inventory.'))
    return panel
  }
  const featuredLabel = featured.charAt(0).toUpperCase() + featured.slice(1)
  const weeklyFeature = createUiSurface('section', 'quest-weekly-feature', 'artwork')
  weeklyFeature.setAttribute('aria-label', 'Weekly paint boost')
  const featuredCar = element('img', 'quest-featured-car')
  featuredCar.src = vehicleBitmapUrl(featured)
  featuredCar.alt = `${featuredLabel} car`
  featuredCar.decoding = 'async'
  const weeklyCopy = element('div', 'quest-weekly-copy')
  weeklyCopy.append(element('span', 'quest-weekly-kicker', 'THIS WEEK'),
    element('strong', undefined, `${featuredLabel} paint boost`),
    element('span', undefined, `Weekly rewards: ${featuredLabel} paints only`))
  weeklyFeature.append(featuredCar, weeklyCopy,
    element('span', 'quest-daily-eligibility', 'Daily · all cars'))
  return weeklyFeature
}

function createQuestPeriodSection(period: QuestPeriod, progress: QuestProgress, claim: (request: QuestClaim) => void): HTMLElement {
  const section = createUiSurface('section', 'quest-period', 'dense')
  const complete = completedQuests(progress, period)
  const heading = element('div', 'quest-period-heading')
  heading.append(element('h3', 'quest-period-title', QUEST_PERIOD_VIEW[period].title),
    element('span', 'quest-period-count', `${complete}/${QUEST_OBJECTIVES.length}`))
  const resetAt = new Date((progress.id + QUEST_PERIOD_VIEW[period].days) * 86_400_000)
  const reset = element('p', 'quest-reset', `Resets ${new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(resetAt)}`)
  reset.title = resetAt.toISOString()
  const overall = element('progress', 'quest-overall-progress')
  overall.max = QUEST_OBJECTIVES.length
  overall.value = complete
  overall.setAttribute('aria-label', `${period} quests completed`)
  const bonusReady = claimableRewards(progress, period).includes('bonus')
  const bonus = createBonusRow(progress, period, claim)
  section.append(heading, reset, overall)
  if (bonusReady) section.append(bonus)
  for (const kind of QUEST_OBJECTIVES) section.append(createQuestRow(kind, progress, period, claim))
  if (!bonusReady) section.append(bonus)
  return section
}

function forgeQuestNote(period: QuestPeriod, snapshot: QuestSnapshot, now: number, rehearsal: boolean): HTMLElement | undefined {
  const season = snapshot.currentSeason ?? winterSeason
  if (snapshot.accountKind !== 'registered' || (!isForgeActive(now, season) && !rehearsal)) return undefined
  const progress = season.id === winterSeason.id ? snapshot.forgePass : snapshot.seasonPasses?.find(pass => pass.season.id === season.id)?.progress
  const complete = forgeLevel(progress) === season.levels
  if (period === 'daily') {
    return complete ? undefined : element('p', 'quest-reset',
      `Complete any ${FORGE_DAILY_QUESTS} of ${QUEST_OBJECTIVES.length} for today’s ${PASS_NAME} level.`)
  }
  return forgeWeeklyNote(snapshot, now, progress?.cups ?? [], complete)
}

function forgeWeeklyNote(snapshot: QuestSnapshot, now: number, cups: readonly number[], complete: boolean): HTMLElement {
  const row = element('div', 'quest-row')
  const detail = element('div', 'quest-detail')
  const cup = snapshot.weeklyCup
  const week = cup && activeWeeklyCup(cup, now) ? cup.snapshot.week : undefined
  const description = complete ? `${PASS_NAME} complete` : `+1 ${PASS_NAME} level per Cup, awarded automatically`
  detail.append(element('strong', 'quest-label', 'Finish a Weekly Cup'), element('span', 'quest-reset', description))
  row.append(createRaceIcon('weekly', 'quest-kind-icon'), detail)
  if (week !== undefined && cups.includes(week)) row.append(element('span', 'quest-reset', 'Earned for this Cup'))
  else if (week !== undefined && creditedCup(snapshot, week)) row.append(element('span', 'quest-reset', 'Earned in a previous season'))
  else if (cups.length > 0) row.append(element('span', 'quest-reset',
    `${cups.length} ${cups.length === 1 ? 'level' : 'levels'} earned this season`))
  return row
}

function creditedCup(snapshot: QuestSnapshot, week: number): boolean {
  return Boolean(snapshot.forgePass?.cups?.includes(week) || snapshot.seasonPasses?.some(pass => pass.progress.cups?.includes(week)))
}

function createBonusRow(progress: QuestProgress, period: QuestPeriod, claim: (request: QuestClaim) => void): HTMLElement {
  const row = element('div', 'quest-row quest-bonus')
  const detail = element('div', 'quest-detail')
  const complete = completedQuests(progress, period)
  const bonusReady = claimableRewards(progress, period).includes('bonus')
  const summary = bonusReady ? `${complete}/${QUEST_OBJECTIVES.length} complete · redeem your bonus`
    : `Complete any ${QUEST_BONUS_TARGET} · ${complete}/${QUEST_OBJECTIVES.length}`
  detail.append(element('strong', 'quest-label', 'Completion bonus'), element('span', 'quest-reset', summary))
  row.append(createRaceIcon('bonus', 'quest-kind-icon'), detail, rewardControl(progress, period, 'bonus', claim))
  if (bonusReady) row.classList.add('quest-bonus--ready')
  return row
}

function createQuestRow(kind: typeof QUEST_OBJECTIVES[number], progress: QuestProgress, period: QuestPeriod,
  claim: (request: QuestClaim) => void): HTMLElement {
  const label = questLabel(kind, period, progress.id)
  const rule = QUEST_RULES[kind][period]
  const detail = element('div', 'quest-detail')
  detail.append(createRewardProgress(label, questCount(progress, kind), rule.target, `${period} ${label}`))
  appendFeaturedGoal(detail, kind, period, progress)
  const row = element('div', 'quest-row')
  row.append(createRaceIcon(questIcons[kind], 'quest-kind-icon'), detail, rewardControl(progress, period, kind, claim))
  return row
}

function createPeriodTabs(available: (period: QuestPeriod) => readonly QuestReward[], initial: QuestPeriod,
  select?: (period: QuestPeriod) => void): { readonly element: HTMLElement; readonly setPeriod: (period: QuestPeriod) => void;
    readonly active: () => QuestPeriod; readonly addSection: (period: QuestPeriod, section: HTMLElement) => void } {
  let active = initial
  const tabs = element('nav', 'quest-tabs')
  tabs.setAttribute('aria-label', 'Quest period')
  const tabButtons = new Map<QuestPeriod, HTMLButtonElement>()
  const sections = new Map<QuestPeriod, HTMLElement>()
  const setPeriod = (period: QuestPeriod) => {
    active = period
    for (const [id, section] of sections) section.hidden = id !== active
    for (const [id, tab] of tabButtons) tab.setAttribute('aria-pressed', String(id === active))
  }
  for (const period of ['daily', 'weekly'] as const) {
    const ready = available(period).length
    const label = QUEST_PERIOD_VIEW[period].label
    const tab = button(label, `quest-period-${period}`, () => {
      if (period !== active) {
        if (select) select(period)
        else setPeriod(period)
      }
    }, 'quest-tab')
    if (ready) tab.append(element('span', 'quest-tab-ready', String(ready)))
    tab.setAttribute('aria-label', ready ? `${label}, ${ready} rewards ready` : label)
    tabs.append(tab)
    tabButtons.set(period, tab)
  }
  const addSection = (period: QuestPeriod, section: HTMLElement) => {
    sections.set(period, section)
    section.hidden = period !== active
  }
  return { element: tabs, setPeriod, active: () => active, addSection }
}

function createQuestToolbar(ledger: QuestSnapshot['ledger'], pending: number, readyCans: number,
  { claimAll, active, showCollection, available }: {
    claimAll: QuestModalOptions['claimAll']
    active: () => QuestPeriod
    showCollection: () => void
    available: (period: QuestPeriod) => readonly QuestReward[]
  }): HTMLElement {
  const toolbar = element('div', 'quest-toolbar')
  const collection = createMenuAction('My paints', 'quest-paint-collection', showCollection)
  collection.classList.add('quest-collection-action')
  collection.prepend(createSprayCanIcon())
  toolbar.append(collection)
  if (pending) {
    const ready = element('span', 'quest-ready-amount', `+${readyCans} cans ready`)
    ready.setAttribute('role', 'status')
    toolbar.append(ready)
    if (pending > 1 && claimAll) {
      toolbar.append(createMenuAction('Redeem all', 'claim-all-quests', () => {
        const requests = (['daily', 'weekly'] as const).flatMap(period =>
          available(period).map(reward => ({ period, periodId: ledger[period].id, reward })))
        claimAll(requests, active())
      }, 'primary'))
    }
  }
  return toolbar
}

function appendQuestSyncStatus(view: HTMLElement, snapshot: QuestSnapshot, reconnect?: () => void): void {
  if (snapshot.accountKind === 'guest') view.append(element('p', 'quest-reset', 'Sign in to verify Arcade medals.'))
  else if (!snapshot.accountKind) view.append(element('p', 'quest-reset', 'Drift and Arcade require online verification.'))
  if (snapshot.source !== 'cloud') return
  const status = element('p', `quest-sync-status${snapshot.error ? ' quest-sync-status--error' : ''}`)
  status.setAttribute(snapshot.error ? 'role' : 'aria-live', snapshot.error ? 'alert' : 'polite')
  status.textContent = snapshot.error ? `Sync issue · ${snapshot.error}` : snapshot.readOnly ? 'Syncing account progress…' : 'Synced to your account'
  view.append(status)
  if (snapshot.error && reconnect) view.append(createMenuAction('Reconnect account', 'quest-reconnect', reconnect))
}

function liveEventDuration(milliseconds: number): string {
  const hours = Math.max(0, Math.ceil(milliseconds / 3_600_000))
  if (hours < 24) return hours + (hours === 1 ? ' hour' : ' hours')
  const days = Math.ceil(hours / 24)
  return days + (days === 1 ? ' day' : ' days')
}

function liveEventObjective(event: LiveEventProgress): string {
  const verb = event.challenge.objective === 'win' ? 'Win' : 'Finish'
  const races = event.challenge.target + (event.challenge.target === 1 ? ' race' : ' races')
  return `${verb} ${races}${event.challenge.car ? ` using the ${event.challenge.car} car` : ''}`
}

function createLiveEventRow(event: LiveEventProgress, claim: ((eventId: string) => void) | undefined, now: number): HTMLElement {
  const row = createUiSurface('article', 'live-event-row', 'dense')
  row.dataset.eventId = event.id
  const endsAt = eventEndsAt(event)
  const claimed = event.claimed
  const complete = event.count >= event.challenge.target
  const claimable = complete && !claimed && now <= endsAt + CLAIM_GRACE_MS
  const expired = now > endsAt + CLAIM_GRACE_MS
  const progress = element('progress', 'live-event-progress')
  progress.max = event.challenge.target
  progress.value = Math.min(event.count, event.challenge.target)
  progress.setAttribute('aria-label', `${event.title} progress`)
  const copy = element('div', 'live-event-copy')
  const color = event.challenge.rewardColor
  const colorLabel = PAINT_COLORS[color].label
  const owner = paintOwner(color)
  const rarity = paintRarity(owner, color)
  copy.append(element('h4', 'live-event-title', event.title),
    element('p', 'live-event-objective', liveEventObjective(event)),
    element('p', 'live-event-reward', `${event.challenge.rewardCount} × ${owner.charAt(0).toUpperCase()}${owner.slice(1)} · ${rarity} · ${colorLabel} paint`),
    element('p', 'live-event-progress-label', `${event.count}/${event.challenge.target} complete`))
  let status: string
  if (claimed) status = 'Reward claimed'
  else if (complete && expired) status = 'Claim window ended'
  else if (complete && now > endsAt) status = `Reward ready · claim within ${liveEventDuration(endsAt + CLAIM_GRACE_MS - now)}`
  else if (claimable) status = 'Reward ready to claim'
  else if (now < event.startsAt) status = `Starts ${new Date(event.startsAt).toLocaleString()}`
  else if (now <= endsAt) status = `Ends in ${liveEventDuration(endsAt - now)}`
  else status = 'Event ended'
  row.append(copy, progress, element('p', 'live-event-status', status))
  if (claimable && claim) {
    const action = createMenuAction('Claim reward', `claim-live-event-${event.id}`, () => claim(event.id), 'primary')
    action.setAttribute('aria-label', `Claim event reward: ${event.title}`)
    row.append(action)
  }
  return row
}

function createLiveEventsSection(events: readonly LiveEventProgress[] | undefined, loading: boolean | undefined,
  error: string | null | undefined, claim: ((eventId: string) => void) | undefined,
  redemption: QuestSnapshot['liveEventRedemption']): HTMLElement {
  const section = createUiSurface('section', 'quest-live-events', 'dense')
  section.setAttribute('aria-label', 'Live events')
  section.append(element('h3', 'quest-live-events-title', 'Events'))
  if (redemption) {
    const receipt = element('p', 'live-event-redemption', 'Reward received · +' + redemption.count + ' ' +
      PAINT_COLORS[redemption.color].label + ' paint ' + (redemption.count === 1 ? 'can' : 'cans'))
    receipt.dataset.redemptionEventId = redemption.eventId
    receipt.setAttribute('role', 'status')
    section.append(receipt)
  }
  if (error) {
    const status = element('p', 'quest-live-events-error', error)
    status.setAttribute('role', 'alert')
    section.append(status)
    return section
  }
  if (loading) {
    const status = element('p', 'quest-live-events-status', 'Loading live events…')
    status.setAttribute('role', 'status')
    section.append(status)
    return section
  }
  if (!events?.length) {
    section.append(element('p', 'quest-live-events-status', 'No live events right now.'))
    return section
  }
  const now = Date.now()
  for (const event of events) section.append(createLiveEventRow(event, claim, now))
  return section
}

export function createQuestsModal(snapshot: QuestSnapshot, close: () => void, claim: (request: QuestClaim) => void,
  options: QuestModalOptions = {}): HTMLElement {
  const { ledger, error } = snapshot
  const frame = createModalFrame('Quests', '', close, 'quests-modal')
  const title = frame.header.querySelector('.modal-title')
  frame.header.querySelector('.modal-subtitle')?.remove()
  frame.overlay.dataset.modal = 'quests'
  if (snapshot.unavailable) return createUnavailableQuestView(frame, error, options.reconnect)
  const available = (period: QuestPeriod) => claimableRewards(ledger[period], period)
  const active = options.selected ?? preferredQuestPeriod(available('daily').length, available('weekly').length)
  const pending = pendingQuestRewards(ledger)
  const readyCans = (['daily', 'weekly'] as const).reduce((sum, period) =>
    sum + available(period).reduce((total, reward) => total + rewardCans(period, reward), 0), 0)
  const questView = element('div', 'quest-view')
  const collectionView = element('div', 'quest-view')
  collectionView.hidden = true
  const back = createMenuAction('← Back to quests', 'quest-collection-back', () => showCollection(false))
  collectionView.append(back, createPaintCollection(ledger, undefined, questFeaturedPaintCar(snapshot)))
  function showCollection(show: boolean): void {
    questView.hidden = show
    collectionView.hidden = !show
    if (title) title.textContent = show ? 'Paint collection' : 'Quests'
    frame.overlay.querySelector('[role="dialog"]')?.setAttribute('aria-label', show ? 'Paint collection' : 'Quests')
    frame.body.scrollTop = 0
    const focusTarget = show ? back : frame.overlay.querySelector<HTMLElement>('[data-action="quest-paint-collection"]')
    focusTarget?.focus({ preventScroll: true })
  }
  const tabs = createPeriodTabs(available, active, options.select)
  const toolbar = createQuestToolbar(ledger, pending, readyCans, { claimAll: options.claimAll, active: tabs.active, showCollection: () => showCollection(true), available })
  appendQuestSyncStatus(questView, snapshot, options.reconnect)
  questView.append(toolbar, createWeeklyFeature(snapshot), tabs.element)
  frame.body.append(questView, collectionView)
  if (error) {
    const message = element('p', 'modal-subtitle', error)
    message.setAttribute('role', 'alert')
    frame.body.append(message)
  }
  const periods = element('div', 'quest-periods')
  const now = options.now ?? Date.now()
  for (const period of ['daily', 'weekly'] as const) {
    const section = createQuestPeriodSection(period, ledger[period], claim)
    const forge = forgeQuestNote(period, snapshot, now, options.rehearsal === true)
    if (forge) section.append(forge)
    tabs.addSection(period, section)
    periods.append(section)
  }
  questView.append(periods, element('p', 'quest-reset quest-expiry', 'Unclaimed rewards expire at reset.'),
    createLiveEventsSection(snapshot.liveEvents, snapshot.eventsLoading, snapshot.eventsError,
      snapshot.readOnly ? undefined : options.onClaimEvent, snapshot.liveEventRedemption))
  if (snapshot.readOnly) {
    for (const control of frame.overlay.querySelectorAll<HTMLButtonElement>('[data-reward-state="ready"], [data-action="claim-all-quests"]')) control.disabled = true
  }
  tabs.setPeriod(active)
  return frame.overlay
}
