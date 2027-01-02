import { PLAYER_ATTRIBUTES, PLAYER_STAT_MAX, type PlayerAttribute, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { DRIFT_ATTRIBUTES, DRIFT_MAX, type DriftBuild } from '@/domain/race/driftBuild'
import { element } from '@/ui/dom'

export const TUNING_STAT_LABELS: Readonly<Record<PlayerAttribute, string>> = {
  speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road',
}

export const DRIFT_LABELS = { steering: 'Steering lock', rearGrip: 'Rear grip', power: 'Power', braking: 'Brake bite' }

const PERCENT = 100

/** Display the saved Garage allocation, not derived vehicle performance. */
export function createCompactTuningMeter(allocation: PlayerStatAllocation | DriftBuild) {
  return 'steering' in allocation
    ? createAllocationMeter(DRIFT_ATTRIBUTES, allocation, DRIFT_LABELS, DRIFT_MAX)
    : createAllocationMeter(PLAYER_ATTRIBUTES, allocation, TUNING_STAT_LABELS, PLAYER_STAT_MAX)
}

export function createAllocationMeter<Key extends string>(attributes: readonly Key[], allocation: Readonly<Record<Key, number>>,
  names: Readonly<Record<Key, string>>, maximum: number, presentation: 'compact' | 'labelled' = 'compact') {
  const meter = element('span', 'car-choice-tuning')
  meter.setAttribute('aria-hidden', 'true')
  const labels: string[] = []
  for (const attribute of attributes) {
    const points = allocation[attribute]
    const label = names[attribute]
    const stat = element('span', 'car-tuning-stat')
    stat.dataset.attribute = attribute
    stat.dataset.points = String(points)
    const bar = element('span', 'car-tuning-meter')
    const fill = element('span', 'car-tuning-fill')
    fill.style.setProperty('--tuning-fill', `${points * PERCENT / maximum}%`)
    bar.append(fill)
    if (presentation === 'labelled') stat.append(element('span', '', label), bar, element('strong', '', `${points}/${maximum}`))
    else stat.append(bar, element('span', 'car-tuning-letter', label.charAt(0)))
    meter.append(stat)
    labels.push(`${label}: ${points} of ${maximum} points`)
  }
  return { meter, description: labels.join('. ') }
}
