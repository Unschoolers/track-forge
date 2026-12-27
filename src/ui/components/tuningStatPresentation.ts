import { PLAYER_ATTRIBUTES, PLAYER_STAT_MAX, type PlayerAttribute, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { element } from '@/ui/dom'

export const TUNING_STAT_LABELS: Readonly<Record<PlayerAttribute, string>> = {
  speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road',
}

const PERCENT = 100

/** Display the saved Garage allocation, not derived vehicle performance. */
export function createCompactTuningMeter(allocation: PlayerStatAllocation) {
  const meter = element('span', 'car-choice-tuning')
  meter.setAttribute('aria-hidden', 'true')
  const labels: string[] = []
  for (const attribute of PLAYER_ATTRIBUTES) {
    const points = allocation[attribute]
    const label = TUNING_STAT_LABELS[attribute]
    const stat = element('span', 'car-tuning-stat')
    stat.dataset.attribute = attribute
    stat.dataset.points = String(points)
    const bar = element('span', 'car-tuning-meter')
    const fill = element('span', 'car-tuning-fill')
    fill.style.setProperty('--tuning-fill', `${points * PERCENT / PLAYER_STAT_MAX}%`)
    bar.append(fill)
    stat.append(bar, element('span', 'car-tuning-letter', label.charAt(0)))
    meter.append(stat)
    labels.push(`${label}: ${points} of ${PLAYER_STAT_MAX} points`)
  }
  return { meter, description: labels.join('. ') }
}
