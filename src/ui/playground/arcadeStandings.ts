import type { AppSnapshot } from '@/application/appState'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { ArcadeBoard, ArcadeKind, ArcadeScore } from '@/domain/playground/arcade'
import { createLeaderboardPodium, renderLeaderboardPodium, showPodiumStatus } from '@/ui/components/leaderboardPodium'
import { createStandingRow, PODIUM, podiumTone } from '@/ui/components/standingRow'
import { createUiSurface, element } from '@/ui/dom'
import { DISTANCE_DECIMALS } from './catalog'

const MS = 1000
const PRECISION = 3

function metrics(kind: ArcadeKind, run: ArcadeScore) {
  const time = `${(run.timeMs / MS).toFixed(PRECISION)}s`
  const car = vehicleBodyLabel(run.car) + (run.playerTuning ? '' : ' · Stock')
  switch (kind) {
    case 'time-bomb': return { car, score: time }
    case 'coin-rush': return { car, score: `${run.count} ${run.count === 1 ? 'coin' : 'coins'}`, detail: time }
    case 'precision-jump': return { car, score: `${run.distance.toFixed(DISTANCE_DECIMALS)} units`, detail: time }
  }
}

function personalRank(rank: number) {
  const label = element('span', 'arcade-rank', 'Your rank')
  label.dataset.podium = podiumTone(rank)
  label.append(element('strong', 'cup-rank-number', `#${rank}`))
  return label
}

export function arcadeStandings(kind: ArcadeKind, state: AppSnapshot) {
  const section = createUiSurface('section', 'arcade-board cup-leaderboard', 'dense')
  const personal = element('div', 'arcade-personal')
  let ownOnPodium = false
  const rows = element('ol', 'cup-track-list')
  rows.id = 'arcade-verified-scores'
  rows.hidden = true
  rows.setAttribute('aria-label', 'Verified scores')
  const { section: preview, podium, action } = createLeaderboardPodium({
    title: 'Current leaders', action: 'arcade-leaderboard', actionLabel: 'Show full leaderboard',
    openLeaderboard: () => setExpanded(rows.hidden === true),
  })
  function setExpanded(expanded: boolean) {
    rows.hidden = !expanded
    podium.hidden = expanded
    personal.hidden = ownOnPodium && !expanded
    action.setAttribute('aria-expanded', String(expanded))
    const label = expanded ? 'Hide full leaderboard' : 'Show full leaderboard'
    action.setAttribute('aria-label', label)
    action.title = label
  }
  action.disabled = true
  action.setAttribute('aria-controls', rows.id)
  action.setAttribute('aria-expanded', 'false')
  const own = element('ul', 'cup-track-list arcade-own-best')
  own.setAttribute('aria-label', 'Your best score')
  const scores = element('div', 'arcade-scores')
  scores.append(own, rows)
  section.append(preview, personal, scores)

  function show(board: ArcadeBoard) {
    const index = board.entries.findIndex(entry => entry.mine)
    ownOnPodium = index >= 0 && index < PODIUM.third
    personal.replaceChildren(...(index >= 0 ? [personalRank(index + 1)] : []))
    const avatar = selectProfileAvatar(profileAvatarContext(state))
    const entries = board.entries.map((entry, i) => ({ ...entry, rank: i + 1, ...(entry.mine && avatar ? { avatar } : {}) }))
    renderLeaderboardPodium(podium, entries.map(entry => ({ ...entry, score: metrics(kind, entry).score })), 'Be the first to set a score.')
    rows.replaceChildren(...entries.map(entry => createStandingRow(entry, entry.rank, metrics(kind, entry))))
    action.disabled = !entries.length
    setExpanded(!rows.hidden && entries.length > 0)
    own.replaceChildren()
    if (board.best && index < 0) {
      const best = { ...board.best, name: 'Your best', mine: true, ...(avatar ? { avatar } : {}) }
      own.append(createStandingRow(best, undefined, metrics(kind, best)))
    }
  }
  return { section, show, showStatus: (message: string) => showPodiumStatus(podium, message) }
}
