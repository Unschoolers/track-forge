import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { element } from '@/ui/dom'
import { formatTrainingGap, formatTrainingTime } from '@/ui/format'
import { ghostGapTone } from './raceHudGap'
import { setAttributeIfChanged, setTextIfChanged } from './raceHudDom'

type Timing = RaceSessionSnapshot['telemetry']

export function createTrainingStats(panel: HTMLElement, initial: Timing) {
  function stat(label: string, key: string) {
    const row = element('div', 'race-training-stat')
    const value = element('strong', 'label')
    value.setAttribute(`data-training-${key}`, '')
    row.append(element('span', 'label', label), value)
    panel.append(row)
    return value
  }

  const race = stat('Best race', 'race')
  const best = stat('Best lap', 'best')
  const last = stat('Last lap', 'last')
  const gap = stat('Lap gap', 'gap')
  let previous: Timing | undefined
  function update(timing: Timing) {
    if (previous && previous.trainingBestRace === timing.trainingBestRace &&
        previous.bestLapTime === timing.bestLapTime && previous.lastLapTime === timing.lastLapTime &&
        previous.trainingLapGap === timing.trainingLapGap) return
    previous = timing
    setTextIfChanged(race, formatTrainingTime(timing.trainingBestRace))
    setTextIfChanged(best, formatTrainingTime(timing.bestLapTime))
    setTextIfChanged(last, formatTrainingTime(timing.lastLapTime))
    setTextIfChanged(gap, formatTrainingGap(timing.trainingLapGap))
    setAttributeIfChanged(gap, 'data-gap-tone', ghostGapTone(timing.trainingLapGap))
  }
  update(initial)
  return update
}
