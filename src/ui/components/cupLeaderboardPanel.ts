import type { DifficultyId } from '@/domain/model'
import { CUP_RANKING, cupPerformanceScore, cupScore, CUP_DIFFICULTIES, validCupName, weeklyCup, weeklyCupId, isWeeklyCupId, WEEKLY_CUP_START, type CupBoard, type CupLeaderboard, type CupSubmission } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'

/** Explicit loads and publication; never issue requests during races or render ticks. */
export function createCupLeaderboardPanel(cloud: CloudProgressPort | undefined, difficulty: DifficultyId,
  initialBoard: CupBoard = 'curated-v1', run?: CupSubmission, displayName?: string) {
  const root = element('section', 'cup-leaderboard')
  root.append(element('h3', 'cup-lineup-heading', 'GLOBAL LEADERBOARD'),
    element('p', 'modal-subtitle', 'Fastest total time wins · Higher Cup Score is better.'))
  const board = element('select')
  board.setAttribute('aria-label', 'Cup championship')
  for (const [value, label] of [['weekly-v1', 'Weekly World Cup'], ['curated-v1', 'Curated Cup'], ['classic-v1', 'Classic Cup']] as const) {
    const option = element('option', '', label)
    option.value = value
    board.append(option)
  }
  board.value = initialBoard
  let week = run?.week ?? weeklyCupId(Date.now())
  const weeklyLabel = element('p', 'modal-subtitle')
  const weekNav = element('div', 'cup-track-actions')
  const previousWeek = button('Previous week', 'cup-week-previous', () => { week -= 7; reset() }, 'button cup-secondary-action')
  const nextWeek = button('Next week', 'cup-week-next', () => { week += 7; reset() }, 'button cup-secondary-action')
  weekNav.append(previousWeek, nextWeek)
  const level = element('select')
  level.setAttribute('aria-label', 'Cup difficulty')
  for (const value of CUP_DIFFICULTIES) {
    const option = element('option', '', value)
    option.value = value
    level.append(option)
  }
  level.value = difficulty
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const rows = element('ol', 'cup-track-list')
  rows.setAttribute('aria-label', 'World Cup top 25')
  const personal = element('p', 'modal-subtitle')
  let active: AbortController | undefined
  let current: CupLeaderboard | undefined
  const candidateName = displayName?.trim().slice(0, 32)
  const name = validCupName(candidateName) ? candidateName : 'Player'
  const connected = Boolean(cloud?.snapshot() && !cloud.requiresReconnect?.())
  const load = button('VIEW TOP 25', 'cup-board-load', () => { void request('load') }, 'button cup-secondary-action')
  const publish = button('PUBLISH RESULT', 'cup-board-publish', () => { void request('publish') }, 'button button-primary')
  const claim = button('CLAIM COLLECTIBLE', 'cup-week-claim', () => { void request('claim') }, 'button cup-secondary-action')
  const withdraw = button('REMOVE MY RESULT', 'cup-board-withdraw', () => { void request('withdraw') }, 'button cup-secondary-action')
  function controls(busy: boolean) {
    load.disabled = busy || !connected || !cloud?.cupLeaderboard
    publish.disabled = busy || !connected || !run || !cloud?.publishCupResult || (run.week !== undefined && run.week !== weeklyCupId(Date.now()))
    withdraw.disabled = busy || !connected || !current?.personalBest || !cloud?.withdrawCupResult
    board.disabled = level.disabled = busy || Boolean(run)
    const weekly = board.value === 'weekly-v1'
    claim.hidden = !weekly || !current?.personalBest || Boolean(current?.weeklyReward)
    claim.disabled = busy || !connected || !cloud?.claimWeeklyCupReward || !isWeeklyCupId(week)
    if (weekly && !isWeeklyCupId(week)) load.disabled = true
    weeklyLabel.hidden = !weekly
    weekNav.hidden = !weekly || Boolean(run)
    previousWeek.disabled = busy || week <= WEEKLY_CUP_START
    nextWeek.disabled = busy || week >= weeklyCupId(Date.now())
    if (weekly && isWeeklyCupId(week)) {
      const info = weeklyCup(week)
      weeklyLabel.textContent = 'Week of ' + new Date(info.startsAt).toISOString().slice(0, 10) + ' UTC' + (week === weeklyCupId(Date.now()) ? ' · Active' : ' · Ended')
    }
  }
  function render(result: CupLeaderboard) {
    current = result
    rows.replaceChildren()
    if (result.ranking !== CUP_RANKING) {
      status.textContent = 'Leaderboard scoring update pending. Your stored results are preserved.'
      personal.textContent = result.weeklyReward ? 'World Cup racer collectible unlocked: ' + result.weeklyReward.split(':')[0] : ''
      return
    }
    let rank = 0
    for (const [i, entry] of result.entries.entries()) {
      const previous = result.entries[i - 1]
      if (!previous || previous.timeMs !== entry.timeMs) rank = i + 1
      const row = element('li', 'cup-track-row')
      row.append(element('span', 'cup-track-name', rank + '. ' + entry.name + (entry.mine ? ' (You)' : '') + ' · ' + entry.car),
        element('span', 'cup-lineup-count', cupPerformanceScore(entry.timeMs).toLocaleString('en-US') + ' score · ' + formatRaceTime(entry.timeMs / 1000)))
      rows.append(row)
    }
    status.textContent = result.entries.length ? 'Worldwide top 25' : 'No published results yet. Be the first!'
    personal.textContent = (result.personalBest ? 'Your best: ' + cupPerformanceScore(result.personalBest.timeMs).toLocaleString('en-US') + ' score · ' + formatRaceTime(result.personalBest.timeMs / 1000) : '') +
      (result.weeklyReward ? ' · World Cup racer collectible unlocked: ' + result.weeklyReward.split(':')[0] : '')
  }
  async function request(action: 'load' | 'publish' | 'withdraw' | 'claim') {
    if (active || !connected || !cloud) return
    if (action === 'withdraw' && !window.confirm('Remove your public best from this Cup leaderboard?')) return
    const selectedBoard = board.value as CupBoard
    const selectedDifficulty = level.value as DifficultyId
    const selectedWeek = selectedBoard === 'weekly-v1' ? week : undefined
    const controller = new AbortController()
    active = controller
    controls(true)
    status.textContent = action === 'publish' ? 'Publishing…' : 'Loading…'
    try {
      const result = action === 'publish' && run ? await cloud.publishCupResult?.(run, name, controller.signal)
        : action === 'claim' && selectedWeek !== undefined ? await cloud.claimWeeklyCupReward?.(selectedWeek, selectedDifficulty, controller.signal)
        : action === 'withdraw' ? await cloud.withdrawCupResult?.(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
        : await cloud.cupLeaderboard?.(selectedBoard, selectedDifficulty, controller.signal, selectedWeek)
      if (!controller.signal.aborted && result) render(result)
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : 'Cup leaderboard unavailable.'
    } finally {
      if (active === controller) { active = undefined; controls(false) }
    }
  }
  function reset() { current = undefined; rows.replaceChildren(); personal.textContent = ''; status.textContent = connected ? '' : 'Connect your account in Profile to view or publish online results.'; controls(false) }
  board.addEventListener('change', reset)
  level.addEventListener('change', reset)
  root.append(board, level, weeklyLabel, weekNav, load, status, rows, personal)
  if (run) {
    const { timeMs } = cupScore(run)
    root.prepend(element('p', 'cup-lineup-heading', 'Cup Score: ' + cupPerformanceScore(timeMs).toLocaleString('en-US') + ' · ' + formatRaceTime(timeMs / 1000)))
    root.append(element('p', 'modal-subtitle', 'Optionally publish your completed Cup as “' + name + '”. Your in-game name, car, score and total time are visible to other players.'), publish)
  }
  root.append(claim, withdraw)
  if (!connected) status.textContent = 'Connect your account in Profile to view or publish online results.'
  else if (run?.week !== undefined && run.week !== weeklyCupId(Date.now())) status.textContent = 'This weekly Cup has ended. Publication is closed.'
  controls(false)
  return { element: root, cleanup: () => { active?.abort() } }
}
