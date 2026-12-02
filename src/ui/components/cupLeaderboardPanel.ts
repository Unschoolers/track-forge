import type { DifficultyId } from '@/domain/model'
import { CUP_RANKING, cupPerformanceScore, CUP_DIFFICULTIES, weeklyCup, weeklyCupId, isWeeklyCupId, WEEKLY_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isWeeklyCupBoard, type CupBoard, type CupLeaderboard, type CupBoardEntry } from '@/domain/race/cupLeaderboard'
import { isCupMutationAcknowledgement, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'

/** Read and manage public boards. CupFlow owns result publication. */
export function createCupLeaderboardPanel(cloud: CloudProgressPort | undefined, difficulty: DifficultyId,
  initialBoard: CupBoard = SOLO_WEEKLY_BOARD) {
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
  const legacy = button('View legacy results', 'cup-board-legacy-weekly', () => { board = 'weekly-v1'; reset() }, 'button cup-secondary-action')
  weekNav.append(previousWeek, nextWeek, legacy)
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
  const personal = element('section', 'cup-personal-rank')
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
  const connected = Boolean(cloud?.snapshot() && !cloud.requiresReconnect?.())
  const load = button('Retry leaderboard', 'cup-board-load', () => { void request('load') }, 'button cup-secondary-action')
  const withdraw = button('Remove my result', 'cup-board-withdraw', () => { void request('withdraw') }, 'button cup-secondary-action')
  function controls(busy: boolean) {
    load.disabled = busy || !connected || !cloud?.cupLeaderboard
    load.hidden = busy || !connected || Boolean(current)
    withdraw.disabled = busy || !connected || !current?.personalBest || !cloud?.withdrawCupResult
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
    withdraw.hidden = !current?.personalBest
    const weekly = isWeeklyCupBoard(board)
    levels.hidden = board === SOLO_WEEKLY_BOARD
    if (weekly && !isWeeklyCupId(week)) load.disabled = true
    weeklyLabel.hidden = !weekly
    weekNav.hidden = !weekly
    previousWeek.disabled = busy || week <= WEEKLY_CUP_START
    nextWeek.disabled = busy || week >= weeklyCupId(Date.now())
    legacy.hidden = board !== SOLO_WEEKLY_BOARD || !isWeeklyCupId(week)
    legacy.disabled = busy
    if (weekly && isWeeklyCupId(week)) {
      const info = weeklyCup(week)
      weeklyLabel.textContent = (board === 'weekly-v1' ? 'Legacy AI Weekly Cup · ' : '') + 'Week of ' + new Date(info.startsAt).toISOString().slice(0, 10) + ' UTC' + (week === weeklyCupId(Date.now()) ? ' · Active' : ' · Ended')
    }
  }
  function render(result: CupLeaderboard) {
    current = result
    clearStandings()
    if (result.ranking !== CUP_RANKING) {
      status.textContent = 'Leaderboard scoring update pending. Your stored results are preserved.'
      return
    }
    const rowFor = (entry: CupBoardEntry, rank: number) => {
      const row = element('li', 'cup-track-row' + (entry.mine ? ' cup-rank-own' : ''))
      row.append(element('span', 'cup-track-name', rank.toLocaleString('en-US') + '. ' + entry.name + (entry.mine ? ' (You)' : '') + ' · ' + entry.car),
        element('span', 'cup-lineup-count', cupPerformanceScore(entry.timeMs).toLocaleString('en-US') + ' score · ' + formatRaceTime(entry.timeMs / 1000)))
      return row
    }
    let rank = 0
    let legacyRank: number | undefined
    for (const [i, entry] of result.entries.entries()) {
      const previous = result.entries[i - 1]
      if (!previous || previous.timeMs !== entry.timeMs) rank = i + 1
      if (entry.mine) legacyRank = rank
      ;(i < 3 ? rows : remaining).append(rowFor(entry, rank))
    }
    const ownRank = result.personalRank ?? legacyRank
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
    topHeading.hidden = rows.hidden = !result.entries.length
    more.hidden = remaining.childElementCount === 0
    status.textContent = result.entries.length ? '' : 'No published results yet. Be the first!'
  }
  async function request(action: 'load' | 'withdraw') {
    if (active || !connected || !cloud || !cloud.cupLeaderboard || (isWeeklyCupBoard(board) && !isWeeklyCupId(week))) return
    if (action === 'withdraw' && !window.confirm('Remove your public best from this Cup leaderboard?')) return
    const selectedBoard = board
    const selectedDifficulty = selectedBoard === SOLO_WEEKLY_BOARD ? SOLO_CUP_DIFFICULTY : level
    const selectedWeek = isWeeklyCupBoard(selectedBoard) ? week : undefined
    const controller = new AbortController()
    active = controller
    let mutationAccepted = false
    controls(true)
    status.textContent = 'Loading…'
    try {
      if (action === 'withdraw') {
        const result = await cloud.withdrawCupResult?.(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
        if (!result || controller.signal.aborted) return
        if (isCupMutationAcknowledgement(result, 'withdraw')) {
          mutationAccepted = true
          current = undefined
          clearStandings()
          status.textContent = 'Result removed. Refreshing leaderboard…'
          const refreshed = await cloud.cupLeaderboard?.(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
          if (!controller.signal.aborted && refreshed) render(refreshed)
        } else render(result)
      } else {
        const result = await cloud.cupLeaderboard?.(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
        if (!controller.signal.aborted && result) render(result)
      }
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = mutationAccepted
        ? 'Result removed, but the leaderboard could not refresh. Retry the leaderboard.'
        : error instanceof Error ? error.message : 'Cup leaderboard unavailable.'
    } finally {
      if (active === controller) { active = undefined; controls(false) }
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
    status.textContent = connected ? '' : 'Connect your account in Profile to view or publish online results.'
    controls(false)
    void request('load')
  }
  root.append(boards, levels, weeklyLabel, weekNav, status, personal, topHeading, rows, nearbyHeading, nearby, more, load, withdraw)
  reset()
  return { element: root, cleanup: () => { active?.abort() } }
}
