import type { DifficultyId } from '@/domain/model'
import { CUP_DIFFICULTIES, validCupName, type CupBoard, type CupLeaderboard, type CupSubmission } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'

/** Explicit loads and publication; never issue requests during races or render ticks. */
export function createCupLeaderboardPanel(cloud: CloudProgressPort | undefined, difficulty: DifficultyId,
  initialBoard: CupBoard = 'curated-v1', run?: CupSubmission, displayName?: string) {
  const root = element('section', 'cup-leaderboard')
  root.append(element('h3', 'cup-lineup-heading', 'GLOBAL LEADERBOARD'),
    element('p', 'modal-subtitle', 'Casual online results · points first, total race time breaks ties.'))
  const board = element('select')
  board.setAttribute('aria-label', 'Cup championship')
  for (const [value, label] of [['curated-v1', 'Curated Cup'], ['classic-v1', 'Classic Cup']] as const) {
    const option = element('option', '', label)
    option.value = value
    board.append(option)
  }
  board.value = initialBoard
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
  const withdraw = button('REMOVE MY RESULT', 'cup-board-withdraw', () => { void request('withdraw') }, 'button cup-secondary-action')
  function controls(busy: boolean) {
    load.disabled = busy || !connected || !cloud?.cupLeaderboard
    publish.disabled = busy || !connected || !run || !cloud?.publishCupResult
    withdraw.disabled = busy || !connected || !current?.personalBest || !cloud?.withdrawCupResult
    board.disabled = level.disabled = busy || Boolean(run)
  }
  function render(result: CupLeaderboard) {
    current = result
    rows.replaceChildren()
    let rank = 0
    for (const [i, entry] of result.entries.entries()) {
      const previous = result.entries[i - 1]
      if (!previous || previous.points !== entry.points || previous.timeMs !== entry.timeMs) rank = i + 1
      const row = element('li', 'cup-track-row')
      row.append(element('span', 'cup-track-name', rank + '. ' + entry.name + (entry.mine ? ' (You)' : '') + ' · ' + entry.car),
        element('span', 'cup-lineup-count', entry.points + ' pts · ' + formatRaceTime(entry.timeMs / 1000)))
      rows.append(row)
    }
    status.textContent = result.entries.length ? 'Worldwide top 25' : 'No published results yet. Be the first!'
    personal.textContent = result.personalBest ? 'Your best: ' + result.personalBest.points + ' pts · ' + formatRaceTime(result.personalBest.timeMs / 1000) : ''
  }
  async function request(action: 'load' | 'publish' | 'withdraw') {
    if (active || !connected || !cloud) return
    if (action === 'withdraw' && !window.confirm('Remove your public best from this Cup leaderboard?')) return
    const selectedBoard = board.value as CupBoard
    const selectedDifficulty = level.value as DifficultyId
    const controller = new AbortController()
    active = controller
    controls(true)
    status.textContent = action === 'publish' ? 'Publishing…' : 'Loading…'
    try {
      const result = action === 'publish' && run ? await cloud.publishCupResult?.(run, name, controller.signal)
        : action === 'withdraw' ? await cloud.withdrawCupResult?.(selectedBoard, selectedDifficulty, controller.signal)
        : await cloud.cupLeaderboard?.(selectedBoard, selectedDifficulty, controller.signal)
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
  root.append(board, level, load, status, rows, personal)
  if (run) root.append(element('p', 'modal-subtitle', 'Publish your completed Cup as “' + name + '”. Your in-game name, car, points and time are visible to other players.'), publish)
  root.append(withdraw)
  if (!connected) status.textContent = 'Connect your account in Profile to view or publish online results.'
  controls(false)
  return { element: root, cleanup: () => { active?.abort() } }
}
