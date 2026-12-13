import { createCupPlayerPerformance, type CopyCupBuild } from './cupPlayerPerformance'
import { COMMUNITY_REPORT_REASONS } from '@/domain/community/publicContentPolicy'
import type { DifficultyId } from '@/domain/model'
import { CUP_RANKING, cupPerformanceScore, CUP_DIFFICULTIES, weeklyCup, weeklyCupId, isWeeklyCupId, WEEKLY_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isWeeklyCupBoard, type FixedCupBoard, type CupLeaderboard, type CupBoardEntry } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort, CupBoardContext } from '@/application/progression/cloudProgress'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createRacerPortrait } from '@/ui/components/racerPortrait'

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

/** The hub reads only the active solo board; the host owns request cancellation. */
export function attachWeeklyCupHeroRank(modal: HTMLElement, cloud: CloudProgressPort | undefined): () => void {
  const hero = modal.querySelector<HTMLElement>('.cup-featured')
  const number = hero?.querySelector<HTMLElement>('.cup-featured-rank')
  const label = hero?.querySelector<HTMLElement>('.cup-featured-rank-label')
  const week = Number(hero?.dataset.week)
  if (!number || !label || !isWeeklyCupId(week)) return () => {}
  const controller = new AbortController()
  const show = (value: string, detail: string) => {
    if (controller.signal.aborted) return
    number.textContent = value
    label.textContent = detail
    number.classList.toggle('is-ranked', value.startsWith('#'))
  }
  const owner = cloud?.snapshot()?.userId
  const ownerEpoch = cloud?.accountEpoch?.()
  if (!owner || cloud?.requiresReconnect?.()) show('—', 'Connect to rank')
  else if (!cloud?.cupRank && !cloud?.cupLeaderboard) show('—', 'Rank unavailable')
  else {
    show('—', 'Loading rank…')
    const load = async () => {
      try {
        const result = cloud.cupRank
          ? await cloud.cupRank(SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, controller.signal, week)
          : await cloud.cupLeaderboard?.(SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, controller.signal, week)
        if (controller.signal.aborted) return
        if (cloud.snapshot()?.userId !== owner ||
            (ownerEpoch !== undefined && cloud.accountEpoch?.() !== ownerEpoch) || cloud.requiresReconnect?.()) {
          show('—', 'Connect to rank')
          return
        }
        if (!result || result.ranking !== CUP_RANKING) {
          show('—', 'Rank unavailable')
          return
        }
        const rank = 'rank' in result ? result.rank : result.personalBest ? personalRank(result) : null
        if (rank === null) {
          show('Unranked', 'World rank')
          return
        }
        if (rank === undefined) show('—', 'Rank unavailable')
        else show('#' + rank.toLocaleString('en-US'), 'World rank')
      } catch {
        show('—', 'Rank unavailable')
      }
    }
    void load()
  }
  return () => controller.abort()
}

/** Browse public boards. CupFlow owns result publication. */
export function createCupLeaderboardPanel(cloud: CloudProgressPort | undefined, difficulty: DifficultyId,
  initialBoard: FixedCupBoard | typeof SOLO_WEEKLY_BOARD = SOLO_WEEKLY_BOARD, copy?: CopyCupBuild) {
  const root = element('section', 'cup-leaderboard')
  root.append(element('h3', 'cup-lineup-heading', 'Global leaderboard'),
    element('p', 'modal-subtitle', 'Fastest total time wins · Higher Cup Score is better.'))
  let board = initialBoard
  let level = difficulty
  const boards = element('div', 'cup-board-choices')
  boards.setAttribute('role', 'group')
  boards.setAttribute('aria-label', 'Cup championship')
  const boardChoices = ([
    [SOLO_WEEKLY_BOARD, 'Weekly'], ['curated-v1', 'Curated'], ['classic-v1', 'Classic'],
  ] as const).map(([value, label]) => {
    const choice = button(label, 'cup-board-' + value, () => { board = value; reset() }, 'setup-choice')
    boards.append(choice)
    return { value, choice }
  })
  let week = weeklyCupId(Date.now())
  const weeklyLabel = element('p', 'modal-subtitle')
  const weekNav = element('div', 'cup-track-actions')
  const previousWeek = button('Previous week', 'cup-week-previous', () => { week -= 7; reset() }, 'button cup-secondary-action')
  const nextWeek = button('Next week', 'cup-week-next', () => { week += 7; reset() }, 'button cup-secondary-action')
  weekNav.append(previousWeek, nextWeek)
  const levels = element('div', 'cup-board-choices')
  levels.setAttribute('role', 'group')
  levels.setAttribute('aria-label', 'Cup difficulty')
  const levelChoices = CUP_DIFFICULTIES.map(value => {
    const choice = button(value.charAt(0).toUpperCase() + value.slice(1), 'cup-board-difficulty-' + value, () => { level = value; reset() }, 'setup-choice')
    levels.append(choice)
    return { value, choice }
  })
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const rows = element('ol', 'cup-track-list')
  rows.setAttribute('aria-label', 'World Cup top 25')
  const personal = createUiSurface('section', 'cup-personal-rank')
  personal.setAttribute('aria-live', 'polite')
  const nearby = element('ol', 'cup-track-list')
  nearby.setAttribute('aria-label', 'Racers near your rank')
  const nearbyHeading = element('h3', 'cup-lineup-heading', 'Near your rank')
  const topHeading = element('h3', 'cup-lineup-heading', 'Global leaders')
  const more = element('details', 'cup-board-more')
  const remaining = element('ol', 'cup-track-list')
  remaining.setAttribute('aria-label', 'Remaining top 25')
  more.append(element('summary', 'cup-format-note', 'More standings · Top 25'), remaining)
  let active: AbortController | undefined
  let current: CupLeaderboard | undefined
  let safetyBusy = false
  let disposed = false
  const owner = cloud?.snapshot()?.userId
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

  function currentBoard(): CupBoardContext {
    return { board, difficulty: board === SOLO_WEEKLY_BOARD ? SOLO_CUP_DIFFICULTY : level,
      ...(isWeeklyCupBoard(board) ? { week } : {}) }
  }
  function currentAccount() {
    return !disposed && owner !== undefined && cloud?.snapshot()?.userId === owner && !cloud.requiresReconnect?.()
  }
  function closeSafety(focus?: HTMLElement) {
    safetyPanel.hidden = true
    safetyPanel.replaceChildren()
    delete safetyPanel.dataset.view
    focus?.focus()
  }
  async function runSafety(operation: () => Promise<void>) {
    if (safetyBusy || active || !currentAccount()) return
    safetyBusy = true
    controls(true)
    safetyStatus.textContent = ''
    try { await operation() }
    catch (error) {
      if (currentAccount()) safetyStatus.textContent = error instanceof Error ? error.message : 'Community action unavailable.'
    } finally {
      safetyBusy = false
      if (!disposed) controls(Boolean(active))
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
  function showEntrySafety(entry: CupBoardEntry, trigger: HTMLButtonElement) {
    if (safetyBusy || active || !currentAccount() || !entry.moderation || !cloud?.moderateCupEntry) return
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
        current = undefined
        await request()
        if (currentAccount()) safetyStatus.textContent = 'Racer blocked. Open Community safety below the standings to undo.'
      })
    }, 'button'), button('Cancel', 'cup-cancel-report', () => { if (!safetyBusy) closeSafety(trigger) }, 'button'))
    safetyStatus.after(safetyPanel)
    safetyPanel.hidden = false
    safetyPanel.dataset.view = 'entry'
    safetyPanel.replaceChildren(heading, kind, reason, actions)
    kind.focus()
    safetyPanel.scrollIntoView?.({ block: 'nearest' })
  }
  const connected = Boolean(cloud?.snapshot() && !cloud.requiresReconnect?.())
  const load = button('Retry leaderboard', 'cup-board-load', () => { void request() }, 'button cup-secondary-action')
  function controls(busy: boolean) {
    manage.disabled = busy
    for (const control of safetyPanel.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select')) control.disabled = busy
    load.disabled = busy || !connected || !cloud?.cupLeaderboard
    load.hidden = busy || !connected || Boolean(current)
    for (const { value, choice } of boardChoices) {
      choice.disabled = busy
      choice.classList.toggle('active', board === value)
      choice.setAttribute('aria-pressed', String(board === value))
    }
    for (const { value, choice } of levelChoices) {
      choice.disabled = busy
      choice.classList.toggle('active', level === value)
      choice.setAttribute('aria-pressed', String(level === value))
    }
    const weekly = isWeeklyCupBoard(board)
    levels.hidden = board === SOLO_WEEKLY_BOARD
    if (weekly && !isWeeklyCupId(week)) load.disabled = true
    weeklyLabel.hidden = !weekly
    weekNav.hidden = !weekly
    previousWeek.disabled = busy || week <= WEEKLY_CUP_START
    nextWeek.disabled = busy || week >= weeklyCupId(Date.now())
    if (weekly && isWeeklyCupId(week)) {
      const info = weeklyCup(week)
      weeklyLabel.textContent = 'Week of ' + new Date(info.startsAt).toISOString().slice(0, 10) + ' UTC' + (week === weeklyCupId(Date.now()) ? ' · Active' : ' · Ended')
    }
  }
  function togglePerformance(row: HTMLElement, entry: CupBoardEntry, trigger: HTMLElement) {
    if (!currentAccount() || active || safetyBusy) return
    const existing = row.querySelector('.cup-player-performance-panel')
    for (const panel of root.querySelectorAll('.cup-player-performance-panel')) panel.remove()
    for (const control of root.querySelectorAll('[data-action="cup-player-performance"]')) control.setAttribute('aria-expanded', 'false')
    if (existing || !isWeeklyCupId(week)) return
    row.append(createCupPlayerPerformance(entry, weeklyCup(week).trackIds, copy))
    trigger.setAttribute('aria-expanded', 'true')
  }
  function rowFor(entry: CupBoardEntry, rank: number) {
    const row = element('li', 'cup-track-row' + (entry.mine ? ' cup-rank-own' : ''))
    const identity = board === SOLO_WEEKLY_BOARD
      ? button('', 'cup-player-performance', () => togglePerformance(row, entry, identity), 'cup-track-name cup-player-link')
      : element('span', 'cup-track-name')
    if (identity instanceof HTMLButtonElement) identity.setAttribute('aria-expanded', 'false')
    const name = rank.toLocaleString('en-US') + '. ' + entry.name + (entry.mine ? ' (You)' : '')
    identity.title = name
    identity.append(element('span', 'cup-racer-name', name), element('small', 'cup-racer-car', ' · ' + entry.car))
    const metrics = element('span', 'cup-lineup-count')
    metrics.append(element('span', 'cup-racer-score', cupPerformanceScore(entry.timeMs).toLocaleString('en-US') + ' score'),
      element('span', 'cup-racer-time', ' · ' + formatRaceTime(entry.timeMs / 1000)))
    row.append(createRacerPortrait(entry.name, entry.avatar), identity, metrics)
    if (!entry.mine && entry.moderation && cloud?.moderateCupEntry) {
      // Dense standings: use a painted control, with one glass surface for the opened actions.
      const options = button('⋯', 'cup-moderate-entry', () => showEntrySafety(entry, options), 'track-mini-button')
      options.setAttribute('aria-label', 'Report or block ' + entry.name)
      row.append(options)
    }
    return row
  }
  function render(result: CupLeaderboard) {
    current = result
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
    status.textContent = result.entries.length ? '' : 'No published results yet. Be the first!'
  }
  function renderPersonalRank(result: CupLeaderboard, ranked: ReturnType<typeof rankedEntries>) {
    const ownRank = personalRank(result, ranked)
    personal.hidden = false
    personal.append(element('span', 'cup-eyebrow', 'Your worldwide rank'),
      element('strong', 'cup-rank-number', ownRank === undefined ? '—' : '#' + ownRank.toLocaleString('en-US')))
    if (result.totalPlayers !== undefined) personal.append(element('p', 'cup-format-note',
      'Out of ' + result.totalPlayers.toLocaleString('en-US') + ' racers' +
      (ownRank !== undefined && result.totalPlayers > 0 ? ' · Top ' + (ownRank / result.totalPlayers * 100).toLocaleString('en-US', { maximumSignificantDigits: 3 }) + '%' : '')))
    if (result.personalBest) {
      personal.append(element('p', 'cup-format-note', 'Your best: ' + cupPerformanceScore(result.personalBest.timeMs).toLocaleString('en-US') + ' score · ' + formatRaceTime(result.personalBest.timeMs / 1000)))
      if (ownRank === undefined) personal.append(element('p', 'cup-format-note', 'Worldwide rank unavailable until the server is updated.'))
      if (result.neighbors?.length && ownRank !== undefined) {
        nearbyHeading.hidden = nearby.hidden = false
        const neighbors = [...result.neighbors, { ...result.personalBest, rank: ownRank }].sort((a, b) => a.timeMs - b.timeMs)
        nearby.append(...neighbors.map(entry => rowFor(entry, entry.rank)))
      }
    } else personal.append(element('p', 'cup-format-note', 'Finish and publish a Cup to earn your rank.'))
  }
  async function request() {
    if (disposed || active || !connected || !cloud || !cloud.cupLeaderboard || (isWeeklyCupBoard(board) && !isWeeklyCupId(week))) return
    const selectedBoard = board
    const selectedDifficulty = selectedBoard === SOLO_WEEKLY_BOARD ? SOLO_CUP_DIFFICULTY : level
    const selectedWeek = isWeeklyCupBoard(selectedBoard) ? week : undefined
    const controller = new AbortController()
    active = controller
    controls(true)
    status.textContent = 'Loading…'
    try {
      const result = await cloud.cupLeaderboard(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
      if (!controller.signal.aborted && currentAccount() && result) render(result)
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : 'Cup leaderboard unavailable.'
    } finally {
      if (active === controller) { active = undefined; controls(safetyBusy) }
    }
  }
  function clearStandings() {
    rows.replaceChildren()
    remaining.replaceChildren()
    personal.replaceChildren()
    nearby.replaceChildren()
    personal.hidden = nearby.hidden = nearbyHeading.hidden = topHeading.hidden = rows.hidden = more.hidden = true
    more.open = false
  }
  function reset() {
    current = undefined
    clearStandings()
    closeSafety()
    safetyStatus.textContent = ''
    status.textContent = connected ? '' : 'Connect your account in Profile to view or publish online results.'
    controls(false)
    void request()
  }
  root.append(boards, levels, weeklyLabel, weekNav, status, safetyStatus, safetyPanel, personal, topHeading, rows, nearbyHeading, nearby, more, load, communitySafety)
  reset()
  return { element: root, cleanup: () => { disposed = true; active?.abort() } }
}
