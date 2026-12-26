import type { CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { weatherDefinition } from '@/domain/race/weather'
import { element } from '@/ui/dom'
import { createRaceIcon } from './raceIcon'
import { weatherIcon } from './weatherToggle'

export function createCupRoundConditions({ laps, lighting, weather }: CupRoundSettings): HTMLElement {
  const conditions = element('small', 'cup-format-note cup-round-conditions')
  conditions.title = `${lighting} · ${weatherDefinition(weather).label}`
  conditions.append(
    element('span', 'cup-round-lap-count', `${laps} ${laps === 1 ? 'lap' : 'laps'}`),
    lighting === 'night' ? createRaceIcon('moon', 'cup-round-moon') : weatherIcon('clear'),
    element('span', 'visually-hidden', ` · ${conditions.title}`),
  )
  // Clear skies need only the daylight or moon symbol.
  if (weather !== 'clear') conditions.append(weatherIcon(weather))
  return conditions
}
