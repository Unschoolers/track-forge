import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { element } from '@/ui/dom'

const rows: Record<RaceReaction, number> = {
  smile: 0, cry: 1, angry: 2, kiss: 3, skull: 4, peace: 5, cool: 6, taunt: 7,
}

export function createRaceReaction(id: RaceReaction, decorative = false) {
  const icon = element('span', 'race-reaction')
  icon.style.setProperty('--reaction-y', (rows[id] * 100 / 7) + '%')
  if (decorative) icon.setAttribute('aria-hidden', 'true')
  else {
    icon.setAttribute('role', 'img')
    icon.setAttribute('aria-label', id)
  }
  return icon
}
