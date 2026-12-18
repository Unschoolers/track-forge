import type { AppSnapshot } from '@/application/appState'
import { COMMUNITY_REPORT_REASONS } from '@/domain/community/publicContentPolicy'
import type { DifficultyId } from '@/domain/model'
import { CUP_RANKING, cupPerformanceScore, CUP_DIFFICULTIES, weeklyCup, weeklyCupId, isWeeklyCupId, WEEKLY_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isWeeklyCupBoard, type CupBoard, type FixedCupBoard, type CupLeaderboard, type CupBoardEntry } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort, CupBoardContext } from '@/application/progression/cloudProgress'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'

function rankedEntries(result: CupLeaderboard) {
  let rank = 0
  return result.entries.map((entry, index) => {
    if (result.entries[index - 1]?.timeMs !== entry.timeMs) rank = index + 1
    return { entry, rank }
  })
}

function personalRank(result: CupLeaderboard, entries = rankedEntries(result)): number | undefined {
  return result.personalRank ?? entries.find(({ entry }) => entry.mine)?.rank
}

function showPreloadedRank(rank: number | null | 'loading' | 'unavailable', show: (value: string, detail: string) => void): void {
  if (rank === 'loading') show('—', 'Loading rank…')
  else if (rank === 'unavailable') show('—', 'Rank unavailable')
  else if (rank === null) show('Unranked', 'World rank')
  else show(`#${rank.toLocaleString('en-US')}`, 'World rank')
}

interface HeroRankRequest {
  readonly cloud: CloudProgressPort
  readonly owner: string
  readonly epoch: number | undefined
  readonly week: number
  readonly signal: AbortSignal
  readonly podium?: HTMLElement
}

function podiumStatus(podium: HTMLElement | undefined, message: string): void {
  podium?.replaceChildren(element('p', 'cup-hero-podium-status', message))
}

function renderHeroPodium(podium: HTMLElement, result: CupLeaderboard): void {
  // The board already contains one best result per account, in rank order.
  const racers = rankedEntries(result).slice(0, PODIUM.third)
  if (!racers.length) {
    podiumStatus(podium, 'No published results yet.')
    return
  }
  podium.replaceChildren(...racers.map(({ entry, rank }) => {
    const row = createUiSurface('div', 'cup-hero-podium-row', 'dense')
    row.dataset.podium = podiumTone(rank)
    const name = element('span', 'cup-hero-podium-name', entry.name)
    name.title = entry.name
    row.append(element('span', 'cup-hero-podium-rank', `#${rank}`),
      createRacerPortrait(entry.name, entry.avatar), name)
    return row
  }))
}

function heroAccountCurrent({ cloud, owner, epoch }: Pick<HeroRankRequest, 'cloud' | 'owner' | 'epoch'>): boolean {
  return cloud.snapshot()?.userId === owner &&
    (epoch === undefined || cloud.accountEpoch?.() === epoch) && !cloud.requiresReconnect?.()
}

async function readHeroRank({ cloud, owner, epoch, week, signal, podium }: HeroRankRequest, show: (value: string, detail: string) => void): Promise<void> {
  try {
    const result = podium && cloud.cupLeaderboard
      ? await cloud.cupLeaderboard(SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, signal, week)
      : cloud.cupRank
      ? await cloud.cupRank(SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, signal, week)
      : await cloud.cupLeaderboard?.(SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, signal, week)
    if (signal.aborted) return
    if (!heroAccountCurrent({ cloud, owner, epoch })) {
      show('—', 'Connect to rank')
      podiumStatus(podium, 'Connect to view standings.')
      return
    }
    if (!result || result.ranking !== CUP_RANKING) {
      showPreloadedRank('unavailable', show)
      podiumStatus(podium, 'Standings unavailable.')
      return
    }
    if (podium && 'entries' in result) renderHeroPodium(podium, result)
    else if (podium) podiumStatus(podium, 'Standings unavailable.')
    const rank = 'rank' in result ? result.rank : result.personalBest ? personalRank(result) : null
    showPreloadedRank(rank === undefined ? 'unavailable' : rank, show)
  } catch {
    if (signal.aborted) return
    if (!heroAccountCurrent({ cloud, owner, epoch })) {
      show('—', 'Connect to rank')
      podiumStatus(podium, 'Connect to view standings.')
      return
    }
    showPreloadedRank('unavailable', show)
    podiumStatus(podium, 'Standings unavailable.')
  }
}

type HeroRankDisplay = (value: string, detail: string) => void

function resolveHeroRank(cloud: CloudProgressPort | undefined, menu: AppSnapshot['weeklyCupMenu'],
  { week, signal, podium }: Pick<HeroRankRequest, 'week' | 'signal' | 'podium'>, show: HeroRankDisplay): void {
  const owner = cloud?.snapshot()?.userId
  if (!cloud || !owner || cloud.requiresReconnect?.()) {
    show('—', 'Connect to rank')
    podiumStatus(podium, 'Connect to view standings.')
    return
  }
  const cached = menu?.status === 'ready' && menu.week === week && menu.rank !== undefined
  if (cached) {
    showPreloadedRank(menu.rank, show)
    if (!podium) return
  }
  if (!cloud.cupRank && !cloud.cupLeaderboard) {
    showPreloadedRank('unavailable', show)
    podiumStatus(podium, 'Standings unavailable.')
    return
  }
  if (!cached) showPreloadedRank('loading', show)
  podiumStatus(podium, 'Loading standings…')
  const update: HeroRankDisplay = (value, detail) => {
    if (cached && detail === 'Rank unavailable') return
    show(value, detail)
  }
  void readHeroRank({ cloud, owner, epoch: cloud.accountEpoch?.(), week, signal, ...(podium ? { podium } : {}) }, update)
}

/** The hub reads only the active solo board; the host owns request cancellation. */
export function attachWeeklyCupHeroRank(modal: HTMLElement, cloud: CloudProgressPort | undefined, menu?: AppSnapshot['weeklyCupMenu']): () => void {
  const hero = modal.querySelector<HTMLElement>('.cup-featured, .cup-event-overview')
  if (!hero) return () => {}
  const number = hero.querySelector<HTMLElement>('.cup-featured-rank')
  const label = hero.querySelector<HTMLElement>('.cup-featured-rank-label')
  const week = Number(hero.dataset.week)
  if (!number || !label || !isWeeklyCupId(week)) return () => {}
  const controller = new AbortController()
  const podium = modal.querySelector<HTMLElement>('[data-cup-hero-podium]') ?? undefined
  const show: HeroRankDisplay = (value, detail) => {
    if (controller.signal.aborted) return
    number.textContent = value
    label.textContent = detail
    number.classList.toggle('is-ranked', value.startsWith('#'))
  }
  resolveHeroRank(cloud, menu, { week, signal: controller.signal, ...(podium ? { podium } : {}) }, show)
  return () => controller.abort()
}

const PODIUM = { first: 1, second: 2, third: 3 } as const
const boardWeekFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
})

function podiumTone(rank: number | undefined): string {
  switch (rank) {
    case PODIUM.first: return 'gold'
    case PODIUM.second: return 'silver'
    case PODIUM.third: return 'bronze'
    default: return 'field'
  }
}

function rankHeadline(rank: number | undefined, archived: boolean): string {
  switch (rank) {
    case PODIUM.first: return archived ? 'First place' : 'Cup leader'
    case PODIUM.second: return 'Second place'
    case PODIUM.third: return 'Third place'
    default: return rank === undefined ? 'Your next challenge' : 'Keep climbing'
  }
}

function rankFieldNote(result: CupLeaderboard, rank: number | undefined): string | undefined {
  const total = result.totalPlayers
  if (total === undefined) return undefined
  if (total === 1 && rank === 1) return '1 racer · First to set a record'
  const count = `${total.toLocaleString('en-US')} racers`
  if (rank === undefined || total === 0) return count
  const percentile = (rank / total * 100).toLocaleString('en-US', { maximumSignificantDigits: 3 })
  return `${count} · Top ${percentile}%`
}

function rankShowcase(ownRank: number | undefined, archived: boolean): HTMLElement {
  const rank = element('div', 'cup-rank-showcase')
  if (ownRank === PODIUM.first) {
    const crown = element('span', 'cup-rank-crown', '♛')
    crown.setAttribute('aria-hidden', 'true')
    rank.append(crown)
  }
  rank.append(element('span', 'cup-eyebrow', 'Your worldwide rank'),
    element('strong', 'cup-rank-number', ownRank === undefined ? '—' : `#${ownRank.toLocaleString('en-US')}`),
    element('strong', 'cup-rank-headline', rankHeadline(ownRank, archived)))
  return rank
}

function rankMetric(label: string, value: string): HTMLElement {
  const metric = element('div', 'cup-rank-metric')
  metric.append(element('span', 'cup-format-note', label), element('strong', 'cup-rank-metric-value', value))
  return metric
}

function rankBest(entry: CupBoardEntry): HTMLElement {
  const identity = element('div', 'cup-rank-identity')
  identity.append(createRacerPortrait(entry.name, entry.avatar), element('strong', 'cup-rank-player', entry.name))
  const metrics = element('div', 'cup-rank-metrics')
  metrics.append(rankMetric('Cup score', cupPerformanceScore(entry.timeMs).toLocaleString('en-US')),
    rankMetric('Best total time', formatRaceTime(entry.timeMs / 1000)))
  const best = element('div', 'cup-rank-best')
  best.append(identity, metrics)
  return best
}

function racerCar(entry: CupBoardEntry): HTMLElement {
  const car = element('small', 'cup-racer-car')
  const image = element('img', 'cup-racer-car-art')
  image.src = vehicleBitmapUrl(entry.car, false)
  image.alt = ''
  image.loading = 'lazy'
  image.decoding = 'async'
  image.addEventListener('error', () => { image.hidden = true }, { once: true })
  car.append(image, ` · ${entry.car}`)
  return car
}

/** Browse public boards. CupFlow owns result publication. */
interface LeaderboardState {
  board: FixedCupBoard | typeof SOLO_WEEKLY_BOARD
  level: DifficultyId
  week: number
  currentWeek: number
  active: AbortController | undefined
  current: CupLeaderboard | undefined
  safetyBusy: boolean
  disposed: boolean
  owner: string | undefined
}

interface LeaderboardSafetyCallbacks {
  currentAccount: () => boolean
  currentBoard: () => CupBoardContext
  controls: (busy: boolean) => void
  request: () => Promise<void>
  clearStandings: () => void
}

export function createCupLeaderboardPanel(cloud: CloudProgressPort | undefined, difficulty: DifficultyId,
  initialBoard: FixedCupBoard | typeof SOLO_WEEKLY_BOARD = SOLO_WEEKLY_BOARD) {
  const root = createUiSurface('section', 'cup-leaderboard', 'dense')
  root.append(element('p', 'modal-subtitle', 'Fastest total time wins · Higher Cup Score is better.'))
  const currentWeek = weeklyCupId(Date.now())
  const state: LeaderboardState = {
    board: initialBoard, level: difficulty, week: currentWeek, currentWeek,
    active: undefined, current: undefined, safetyBusy: false, disposed: false, owner: cloud?.snapshot()?.userId,
  }
  const connected = Boolean(cloud?.snapshot() && !cloud.requiresReconnect?.())
  function currentBoard(): CupBoardContext {
    return { board: state.board, difficulty: state.board === SOLO_WEEKLY_BOARD ? SOLO_CUP_DIFFICULTY : state.level,
      ...(isWeeklyCupBoard(state.board) ? { week: state.week } : {}) }
  }
  const currentAccount = () => !state.disposed && state.owner !== undefined && cloud?.snapshot()?.userId === state.owner && !cloud.requiresReconnect?.()
  const selection = createLeaderboardSelection(state, cloud, connected, { reset, request: () => request() })
  const standings = createLeaderboardStandings(state, cloud, (entry, trigger) => safety.showEntrySafety(entry, trigger))
  const safety = createLeaderboardSafety(state, cloud, {
    currentAccount, currentBoard, controls, request: () => request(), clearStandings: standings.clearStandings,
  })
  const request = createLeaderboardRequester(state, cloud, connected, { currentAccount, controls, status: standings.status, render: standings.render })
  function controls(busy: boolean): void {
    safety.setBusy(busy)
    selection.controls(busy)
  }
  function reset(): void {
    state.current = undefined
    standings.clearStandings()
    safety.closeSafety()
    safety.safetyStatus.textContent = ''
    standings.status.textContent = connected ? '' : 'Connect your account in Profile to view or publish online results.'
    controls(false)
    void request()
  }
  root.append(selection.boards, selection.levels, selection.weekNav, standings.status,
    safety.safetyStatus, safety.safetyPanel, standings.personal, standings.topHeading, standings.rows,
    standings.nearbyHeading, standings.nearby, standings.more, selection.load, safety.communitySafety)
  reset()
  return { element: root, cleanup: () => { state.disposed = true; state.active?.abort() } }
}

function createLeaderboardSelection(state: LeaderboardState, cloud: CloudProgressPort | undefined, connected: boolean, callbacks: { reset: () => void; request: () => Promise<void> }) {
  const { reset, request } = callbacks
  const boards = element('div', 'cup-board-choices')
  boards.setAttribute('role', 'group')
  boards.setAttribute('aria-label', 'Cup championship')
  const boardChoices = ([
    [SOLO_WEEKLY_BOARD, 'Weekly'], ['curated-v1', 'Curated'], ['classic-v1', 'Classic'],
  ] as const).map(([value, label]) => {
    const choice = button(label, `cup-board-${value}`, () => { state.board = value; reset() }, 'setup-choice')
    boards.append(choice)
    return { value, choice }
  })
  const weeklyLabel = element('p', 'cup-board-week-label')
  const weekNav = element('div', 'cup-board-week-nav')
  const previousWeek = button('‹', 'cup-week-previous', () => { state.week -= 7; reset() }, 'button cup-secondary-action')
  const nextWeek = button('›', 'cup-week-next', () => { state.week += 7; reset() }, 'button cup-secondary-action')
  previousWeek.setAttribute('aria-label', 'Previous week')
  nextWeek.setAttribute('aria-label', 'Next week')
  weekNav.append(previousWeek, weeklyLabel, nextWeek)
  const levels = element('div', 'cup-board-choices')
  levels.setAttribute('role', 'group')
  levels.setAttribute('aria-label', 'Cup difficulty')
  const levelChoices = CUP_DIFFICULTIES.map(value => {
    const choice = button(value.charAt(0).toUpperCase() + value.slice(1), `cup-board-difficulty-${value}`, () => { state.level = value; reset() }, 'setup-choice')
    levels.append(choice)
    return { value, choice }
  })
  const load = button('Retry leaderboard', 'cup-board-load', () => { void request() }, 'button cup-secondary-action')
  function controls(busy: boolean): void {
    load.disabled = busy || !connected || !cloud?.cupLeaderboard
    load.hidden = busy || !connected || Boolean(state.current)
    for (const { value, choice } of boardChoices) {
      choice.disabled = busy
      choice.classList.toggle('active', state.board === value)
      choice.setAttribute('aria-pressed', String(state.board === value))
    }
    for (const { value, choice } of levelChoices) {
      choice.disabled = busy
      choice.classList.toggle('active', state.level === value)
      choice.setAttribute('aria-pressed', String(state.level === value))
    }
    const weekly = isWeeklyCupBoard(state.board)
    levels.hidden = state.board === SOLO_WEEKLY_BOARD
    if (weekly && !isWeeklyCupId(state.week)) load.disabled = true
    weeklyLabel.hidden = !weekly
    weekNav.hidden = !weekly
    previousWeek.disabled = busy || state.week <= WEEKLY_CUP_START
    nextWeek.disabled = busy || state.week >= state.currentWeek
    if (weekly && isWeeklyCupId(state.week)) {
      const info = weeklyCup(state.week)
      weeklyLabel.textContent = `Cup week · ${boardWeekFormat.format(info.startsAt)} UTC · ${state.week === state.currentWeek ? 'Active' : 'Ended'}`
    }
  }
  return { boards, levels, weekNav, load, controls }
}

function createLeaderboardStandings(state: LeaderboardState, cloud: CloudProgressPort | undefined, showEntrySafety: (entry: CupBoardEntry, trigger: HTMLButtonElement) => void) {
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const rows = element('ol', 'cup-track-list')
  rows.setAttribute('aria-label', 'World Cup top 25')
  const personal = createUiSurface('section', 'cup-personal-rank', 'artwork')
  personal.setAttribute('aria-live', 'polite')
  const nearby = element('ol', 'cup-track-list')
  nearby.setAttribute('aria-label', 'Racers near your rank')
  const nearbyHeading = element('h3', 'cup-lineup-heading', 'Near your rank')
  const topHeading = element('h3', 'cup-lineup-heading', 'World standings')
  const more = element('details', 'cup-board-more')
  const remaining = element('ol', 'cup-track-list')
  remaining.setAttribute('aria-label', 'Remaining top 25')
  more.append(element('summary', 'cup-format-note', 'More standings · Top 25'), remaining)
  function rowFor(entry: CupBoardEntry, rank: number) {
    const row = element('li', `cup-track-row${entry.mine ? ' cup-rank-own' : ''}`)
    row.dataset.podium = podiumTone(rank)
    const identity = element('span', 'cup-track-name')
    const name = `${rank.toLocaleString('en-US')}. ${entry.name}${entry.mine ? ' (You)' : ''}`
    identity.title = name
    identity.append(element('span', 'cup-racer-name', name), racerCar(entry))
    const metrics = element('span', 'cup-lineup-count')
    metrics.append(element('span', 'cup-racer-score', `${cupPerformanceScore(entry.timeMs).toLocaleString('en-US')} score`),
      element('span', 'cup-racer-time', ` · ${formatRaceTime(entry.timeMs / 1000)}`))
    row.append(createRacerPortrait(entry.name, entry.avatar), identity, metrics)
    if (!entry.mine && entry.moderation && cloud?.moderateCupEntry) {
      // Dense standings: use a painted control, with one glass surface for the opened actions.
      const options = button('⋯', 'cup-moderate-entry', () => showEntrySafety(entry, options), 'track-mini-button')
      options.setAttribute('aria-label', `Report or block ${entry.name}`)
      row.append(options)
    }
    return row
  }
  function render(result: CupLeaderboard) {
    state.current = result
    clearStandings()
    if (result.ranking !== CUP_RANKING) {
      status.textContent = 'Leaderboard scoring update pending. Your stored results are preserved.'
      return
    }
    const ranked = rankedEntries(result)
    for (const [i, { entry, rank }] of ranked.entries()) {
      ;(i < 3 ? rows : remaining).append(rowFor(entry, rank))
    }
    renderPersonalRank(result, ranked)
    topHeading.hidden = rows.hidden = !result.entries.length
    more.hidden = remaining.childElementCount === 0
    status.textContent = result.entries.length || result.personalBest ? '' : 'No published results yet. Be the first!'
  }
  function renderPersonalRank(result: CupLeaderboard, ranked: ReturnType<typeof rankedEntries>) {
    const ownRank = personalRank(result, ranked)
    personal.hidden = false
    personal.dataset.podium = podiumTone(ownRank)
    const archived = isWeeklyCupBoard(state.board) && state.week !== state.currentWeek
    personal.append(rankShowcase(ownRank, archived))
    if (result.personalBest) personal.append(rankBest(result.personalBest))
    const field = rankFieldNote(result, ownRank)
    if (field) personal.append(element('p', 'cup-format-note', field))
    if (result.personalBest) {
      if (ownRank === undefined) personal.append(element('p', 'cup-format-note', 'Worldwide rank unavailable until the server is updated.'))
      if (result.neighbors?.length && ownRank !== undefined) {
        nearbyHeading.hidden = nearby.hidden = false
        const neighbors = [...result.neighbors, { ...result.personalBest, rank: ownRank }].sort((a, b) => a.timeMs - b.timeMs)
        nearby.append(...neighbors.map(entry => rowFor(entry, entry.rank)))
      }
    } else personal.append(element('p', 'cup-format-note', 'Finish and publish a Cup to earn your rank.'))
  }
  function clearStandings() {
    rows.replaceChildren()
    remaining.replaceChildren()
    personal.replaceChildren()
    delete personal.dataset.podium
    nearby.replaceChildren()
    personal.hidden = nearby.hidden = nearbyHeading.hidden = topHeading.hidden = rows.hidden = more.hidden = true
    more.open = false
  }
  return { status, rows, personal, nearby, nearbyHeading, topHeading, more, clearStandings, render }
}

function createLeaderboardSafety(state: LeaderboardState, cloud: CloudProgressPort | undefined, callbacks: LeaderboardSafetyCallbacks) {
  const { currentAccount, currentBoard, controls, request, clearStandings } = callbacks
  const owner = state.owner
  const safetyPanel = createUiSurface('section', 'cup-safety-panel')
  safetyPanel.hidden = true
  const safetyStatus = element('p', 'modal-subtitle')
  safetyStatus.setAttribute('role', 'status')
  const managesBlocks = Boolean(cloud?.listBlockedCreators && cloud.unblockPublicCreator)
  const manage = button('Blocked racers', 'cup-manage-blocks', () => {
    if (!safetyPanel.hidden && safetyPanel.dataset.view === 'blocked') closeSafety(manage)
    else void runSafety(showBlocked)
  }, 'button cup-secondary-action')
  const communitySafety = element('details', 'cup-community-safety')
  communitySafety.append(element('summary', 'cup-format-note', 'Community safety'), manage)
  communitySafety.hidden = !managesBlocks || !owner

  function closeSafety(focus?: HTMLElement) {
    safetyPanel.hidden = true
    safetyPanel.replaceChildren()
    delete safetyPanel.dataset.view
    focus?.focus()
  }
  async function runSafety(operation: () => Promise<void>) {
    if (state.safetyBusy || state.active || !currentAccount()) return
    state.safetyBusy = true
    controls(true)
    safetyStatus.textContent = ''
    try { await operation() }
    catch (error) {
      if (currentAccount()) safetyStatus.textContent = error instanceof Error ? error.message : 'Community action unavailable.'
    } finally {
      state.safetyBusy = false
      if (!state.disposed) controls(Boolean(state.active))
    }
  }
  async function showBlocked() {
    if (!cloud?.listBlockedCreators) throw new Error('Blocked racers are unavailable.')
    const list = await cloud.listBlockedCreators()
    if (!currentAccount()) return
    communitySafety.append(safetyPanel)
    safetyPanel.dataset.view = 'blocked'
    safetyPanel.hidden = false
    safetyPanel.replaceChildren(element('h3', 'cup-lineup-heading', 'Blocked racers'))
    if (!list.length) safetyPanel.append(element('p', 'modal-subtitle', 'No blocked racers.'))
    for (const racer of list) {
      const actions = element('div', 'cup-track-actions')
      actions.append(element('bdi', '', racer.name), button('Unblock', 'cup-unblock-racer', () => {
        void runSafety(async () => {
          if (!cloud?.unblockPublicCreator) throw new Error('Unblocking racers is unavailable.')
          await cloud.unblockPublicCreator(racer.key)
          if (!currentAccount()) return
          await request()
          await showBlocked()
          if (currentAccount()) safetyStatus.textContent = 'Racer unblocked.'
        })
      }, 'button'))
      safetyPanel.append(actions)
    }
  }
  const showEntrySafety = (entry: CupBoardEntry, trigger: HTMLButtonElement) => renderEntrySafety(entry, trigger, {
    state, cloud, safetyPanel, safetyStatus, currentAccount, currentBoard, runSafety, closeSafety, clearStandings, request,
  })
  function setBusy(busy: boolean): void {
    manage.disabled = busy
    for (const control of safetyPanel.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select')) control.disabled = busy
  }
  return { safetyPanel, safetyStatus, communitySafety, closeSafety, showEntrySafety, setBusy }
}

type LeaderboardSafetyContext = Omit<LeaderboardSafetyCallbacks, 'controls'> & {
  state: LeaderboardState
  cloud: CloudProgressPort | undefined
  safetyPanel: HTMLElement
  safetyStatus: HTMLElement
  runSafety: (operation: () => Promise<void>) => Promise<void>
  closeSafety: (focus?: HTMLElement) => void
}

function renderEntrySafety(entry: CupBoardEntry, trigger: HTMLButtonElement, context: LeaderboardSafetyContext): void {
  const { state, cloud, safetyPanel, safetyStatus, currentAccount, currentBoard, runSafety, closeSafety, clearStandings, request } = context
  if (state.safetyBusy || state.active || !currentAccount() || !entry.moderation || !cloud?.moderateCupEntry) return
  const target = entry.moderation
  const selection = currentBoard()
  const moderate = cloud.moderateCupEntry.bind(cloud)
  const heading = element('h3', 'cup-lineup-heading', 'Report or block')
  heading.append(' ', element('bdi', '', entry.name))
  const kind = element('select', 'cup-safety-select')
  kind.setAttribute('aria-label', 'What to report')
  for (const [value, label] of [['cup-entry', 'Leaderboard entry'], ['creator', 'Racer']] as const) {
    const option = element('option', '', label)
    option.value = value
    kind.append(option)
  }
  const reason = element('select', 'cup-safety-select')
  reason.setAttribute('aria-label', 'Reason for report')
  for (const [value, label] of COMMUNITY_REPORT_REASONS) {
    const option = element('option', '', label)
    option.value = value
    reason.append(option)
  }
  const actions = element('div', 'cup-track-actions')
  actions.append(button('Send report', 'cup-report-send', () => {
    const code = COMMUNITY_REPORT_REASONS.find(([value]) => value === reason.value)?.[0]
    if (code) void runSafety(async () => {
      await moderate(selection, target, { type: 'report', kind: kind.value === 'creator' ? 'creator' : 'cup-entry', reason: code })
      if (!currentAccount()) return
      closeSafety(trigger)
      safetyStatus.textContent = 'Report sent for review.'
    })
  }, 'button'),
  button('Block racer', 'cup-block-racer', () => {
    void runSafety(async () => {
      await moderate(selection, target, { type: 'block' })
      if (!currentAccount()) return
      closeSafety()
      clearStandings()
      state.current = undefined
      await request()
      if (currentAccount()) safetyStatus.textContent = 'Racer blocked. Open Community safety below the standings to undo.'
    })
  }, 'button'), button('Cancel', 'cup-cancel-report', () => { if (!state.safetyBusy) closeSafety(trigger) }, 'button'))
  safetyStatus.after(safetyPanel)
  safetyPanel.hidden = false
  safetyPanel.dataset.view = 'entry'
  safetyPanel.replaceChildren(heading, kind, reason, actions)
  kind.focus()
  safetyPanel.scrollIntoView?.({ block: 'nearest' })
}

function createLeaderboardRequester(state: LeaderboardState, cloud: CloudProgressPort | undefined, connected: boolean, callbacks: {
  currentAccount: () => boolean; controls: (busy: boolean) => void; status: HTMLElement; render: (result: CupLeaderboard) => void
}) {
  const { currentAccount, controls, status, render } = callbacks
  async function refreshCurrentWeek(selectedBoard: CupBoard, controller: AbortController) {
    if (!isWeeklyCupBoard(selectedBoard) || !cloud?.currentWeeklyCupConfiguration) return
    const configuration = await cloud.currentWeeklyCupConfiguration(controller.signal)
    if (controller.signal.aborted || !currentAccount()) return
    const followCurrent = state.week === state.currentWeek
    state.currentWeek = configuration.snapshot.week
    if (followCurrent || state.week > state.currentWeek) state.week = state.currentWeek
  }

  function canRequest() {
    return !state.disposed && !state.active && connected && (!isWeeklyCupBoard(state.board) || isWeeklyCupId(state.week))
  }

  async function request() {
    if (!canRequest() || !cloud?.cupLeaderboard) return
    const selectedBoard = state.board
    const selectedDifficulty = selectedBoard === SOLO_WEEKLY_BOARD ? SOLO_CUP_DIFFICULTY : state.level
    const controller = new AbortController()
    state.active = controller
    controls(true)
    status.textContent = 'Loading…'
    try {
      if (isWeeklyCupBoard(selectedBoard) && cloud.currentWeeklyCupConfiguration) {
        await refreshCurrentWeek(selectedBoard, controller)
        if (controller.signal.aborted || !currentAccount()) return
      }
      const selectedWeek = isWeeklyCupBoard(selectedBoard) ? state.week : undefined
      const result = await cloud.cupLeaderboard(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
      if (!controller.signal.aborted && currentAccount() && result) render(result)
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = leaderboardFailure(error)
    } finally {
      if (state.active === controller) { state.active = undefined; controls(state.safetyBusy) }
    }
  }
  return request
}

function leaderboardFailure(error: unknown): string {
  return error instanceof Error ? error.message : 'Cup leaderboard unavailable.'
}
