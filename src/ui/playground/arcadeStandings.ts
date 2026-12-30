import type { AppSnapshot } from '@/application/appState'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { CAR_SPECS } from '@/domain/config'
import type { ArcadeBoard, ArcadeKind, ArcadeScore } from '@/domain/playground/arcade'
import { createHomeHeroIcon } from '@/ui/components/homeNavigationIcon'
import { createStandingRow, podiumTone } from '@/ui/components/standingRow'
import { createUiSurface, element } from '@/ui/dom'
import { DISTANCE_DECIMALS } from './catalog'

const MS = 1000
const PRECISION = 3

function metrics(kind: ArcadeKind, run: ArcadeScore) {
  const time = `${(run.timeMs / MS).toFixed(PRECISION)}s`
  const car = CAR_SPECS[run.car].name + (run.playerTuning ? '' : ' · Stock')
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
  const heading = element('h3', 'arcade-heading', 'Leaderboard')
  heading.prepend(createHomeHeroIcon('cup'))
  const status = element('p', 'play-help', 'Loading standings…')
  status.setAttribute('role', 'status')
  const rows = element('ol', 'cup-track-list')
  rows.setAttribute('aria-label', 'Verified scores')
  section.append(heading, status, rows)

  function show(board: ArcadeBoard) {
    const index = board.entries.findIndex(entry => entry.mine)
    if (index >= 0) heading.append(personalRank(index + 1))
    const avatar = selectProfileAvatar(profileAvatarContext(state))
    const entries = board.entries.map((entry, i) => {
      const driver = entry.mine && avatar ? { ...entry, avatar } : entry
      return createStandingRow(driver, i + 1, metrics(kind, entry))
    })
    if (board.best && index < 0) {
      const own = { ...board.best, name: 'Your best', mine: true, ...(avatar ? { avatar } : {}) }
      entries.unshift(createStandingRow(own, undefined, metrics(kind, own)))
    }
    status.textContent = entries.length ? '' : 'Be the first to set a score.'
    rows.replaceChildren(...entries)
  }
  return { section, status, show }
}
