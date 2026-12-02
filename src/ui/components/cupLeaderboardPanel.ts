import type { DifficultyId } from '@/domain/model'
import { cupScore, CUP_DIFFICULTIES, validCupName, weeklyCup, weeklyCupId, isWeeklyCupId, WEEKLY_CUP_START, type CupBoard, type CupLeaderboard, type CupSubmission } from '@/domain/race/cupLeaderboard'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { button, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'

/** Explicit loads and publication; never issue requests during races or render ticks. */
export function createCupLeaderboardPanel(cloud: CloudProgressPort | undefined, difficulty: DifficultyId,
  initialBoard: CupBoard = 'curated-v1', run?: CupSubmission, displayName?: string) {
  const root = element('section', 'cup-leaderboard')
  root.append(element('h3', 'cup-lineup-heading', 'Global leaderboard'),
    element('p', 'modal-subtitle', 'Casual online results · points first, total race time breaks ties.'))
  let board = initialBoard
  let level = difficulty
  const boards = element('div', 'cup-board-choices')
  boards.setAttribute('role', 'group')
  boards.setAttribute('aria-label', 'Cup championship')
  const boardChoices = ([
    ['weekly-v1', 'Weekly'], ['curated-v1', 'Curated'], ['classic-v1', 'Classic'],
  ] as const).map(([value, label]) => {
    const choice = button(label, 'cup-board-' + value, () => { board = value; reset() }, 'setup-choice')
    boards.append(choice)
    return { value, choice }
  })
  let week = run?.week ?? weeklyCupId(Date.now())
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
  const personal = element('p', 'modal-subtitle')
  let active: AbortController | undefined
  let current: CupLeaderboard | undefined
  let published = false
  const candidateName = displayName?.trim().slice(0, 32)
  const name = validCupName(candidateName) ? candidateName : 'Player'
  const connected = Boolean(cloud?.snapshot() && !cloud.requiresReconnect?.())
  const load = button('View top 25', 'cup-board-load', () => { void request('load') }, 'button cup-secondary-action')
  const publish = button('Publish result', 'cup-board-publish', () => { void request('publish') }, 'button button-primary')
  const claim = button('Claim collectible', 'cup-week-claim', () => { void request('claim') }, 'button cup-secondary-action')
  const withdraw = button('Remove my result', 'cup-board-withdraw', () => { void request('withdraw') }, 'button cup-secondary-action')
  function controls(busy: boolean) {
    load.disabled = busy || !connected || !cloud?.cupLeaderboard
    publish.disabled = busy || published || !connected || !run || !cloud?.publishCupResult || (run.week !== undefined && run.week !== weeklyCupId(Date.now()))
    withdraw.disabled = busy || !connected || !current?.personalBest || !cloud?.withdrawCupResult
    for (const { value, choice } of boardChoices) {
      choice.disabled = busy || Boolean(run)
      choice.classList.toggle('active', board === value)
      choice.setAttribute('aria-pressed', String(board === value))
    }
    for (const { value, choice } of levelChoices) {
      choice.disabled = busy || Boolean(run)
      choice.classList.toggle('active', level === value)
      choice.setAttribute('aria-pressed', String(level === value))
    }
    withdraw.hidden = !current?.personalBest
    const weekly = board === 'weekly-v1'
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
    personal.textContent = (result.personalBest ? 'Your best: ' + result.personalBest.points + ' pts · ' + formatRaceTime(result.personalBest.timeMs / 1000) : '') +
      (result.weeklyReward ? ' · World Cup racer collectible unlocked: ' + result.weeklyReward.split(':')[0] : '')
  }
  async function request(action: 'load' | 'publish' | 'withdraw' | 'claim') {
    if (active || !connected || !cloud) return
    if (action === 'withdraw' && !window.confirm('Remove your public best from this Cup leaderboard?')) return
    const selectedBoard = board
    const selectedDifficulty = level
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
      if (!controller.signal.aborted && result) {
        render(result)
        if (action === 'publish' && result.personalBest) {
          published = true
          status.textContent = 'Result published · Your best is saved online.'
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : 'Cup leaderboard unavailable.'
    } finally {
      if (active === controller) { active = undefined; controls(false) }
    }
  }
  function reset() { current = undefined; rows.replaceChildren(); personal.textContent = ''; status.textContent = connected ? '' : 'Connect your account in Profile to view or publish online results.'; controls(false) }
  root.append(boards, levels, weeklyLabel, weekNav, load, status, rows, personal)
  if (run) {
    const score = cupScore(run)
    root.prepend(element('p', 'cup-lineup-heading', score.points + ' pts · ' + formatRaceTime(score.timeMs / 1000)),
      element('p', 'modal-subtitle', 'Saved locally. Publish as “' + name + '” to enter the online leaderboard. Your in-game name, car, points and time are public.'), publish)
  }
  root.append(claim, withdraw)
  if (!connected) status.textContent = 'Connect your account in Profile to view or publish online results.'
  else if (run?.week !== undefined && run.week !== weeklyCupId(Date.now())) status.textContent = 'This weekly Cup has ended. Publication is closed.'
  controls(false)
  return { element: root, isBusy: () => Boolean(active), cleanup: () => { active?.abort() } }
}
