import type { CarId } from '@/domain/model'
import type { CupBoardEntry } from '@/domain/race/cupLeaderboard'
import { PLAYER_ATTRIBUTES, DEFAULT_PLAYER_BUILDS, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { PLAYER_TUNING_REVISION } from '@/domain/race/playerTuningSnapshot'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { formatRaceTime } from '@/ui/format'

export type CopyCupBuild = (car: CarId, allocation: PlayerStatAllocation) => boolean
const labels = { speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road' } as const

export function createCupPlayerPerformance(entry: CupBoardEntry, trackIds: readonly string[], copy?: CopyCupBuild): HTMLElement {
  const root = createUiSurface('section', 'cup-player-performance-panel', 'dense')
  root.setAttribute('aria-label', 'Cup performance for ' + entry.name)
  root.append(element('h3', 'cup-lineup-heading', 'Round times & tuning'))
  if (!entry.rounds || entry.rounds.length !== trackIds.length) {
    root.append(element('p', 'modal-subtitle', 'Build unavailable for this result.'))
    return root
  }
  for (const [index, round] of entry.rounds.entries()) {
    const track = OFFICIAL_COURSES.find(course => course.track.id === trackIds[index])?.track
    const section = createUiSurface('section', 'cup-round-build', 'dense')
    section.append(element('h4', 'cup-lineup-heading', `Round ${index + 1} · ${track?.name ?? trackIds[index]}`),
      element('p', 'cup-format-note', formatRaceTime(round.timeMs / 1000)))
    if (round.tuning === undefined) section.append(element('p', 'modal-subtitle', 'Build unavailable'))
    else {
      const allocation = round.tuning === null ? DEFAULT_PLAYER_BUILDS[entry.car] : round.tuning.allocation
      section.append(element('p', 'modal-subtitle', round.tuning === null ? 'Factory build' : 'Recorded build · ' + round.tuning.revision))
      const stats = element('dl', 'cup-build-stats')
      for (const key of PLAYER_ATTRIBUTES) {
        const meter = element('meter')
        meter.min = 0; meter.max = 10; meter.value = allocation[key]
        meter.setAttribute('aria-label', labels[key])
        const value = element('dd')
        value.append(meter, element('span', undefined, String(allocation[key]) + '/10'))
        stats.append(element('dt', undefined, labels[key]), value)
      }
      section.append(stats)
      if (copy && (round.tuning === null || round.tuning.revision === PLAYER_TUNING_REVISION)) {
        const status = element('p', 'modal-subtitle')
        status.setAttribute('role', 'status')
        section.append(createMenuAction('Copy build to my car', 'cup-copy-build-' + index, () => {
          status.textContent = copy(entry.car, allocation) ? 'Build saved to Garage.' : 'Build not saved.'
        }), status)
      }
    }
    root.append(section)
  }
  return root
}
