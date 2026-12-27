import { createUiSurface, element } from '@/ui/dom'
import { createModalFrame, type ModalFrame } from './modalFrame'

export function createCupFinishFrame(trackName: string, context: string, navigation: 'back' | 'screen' = 'back'): ModalFrame {
  const frame = createModalFrame(trackName, context, undefined, 'results-modal race-finish cup-finish', navigation)
  frame.footer.classList.add('race-finish-actions')
  return frame
}

export function createCupFinishHero(outcome: string, time: string | null, timingStatus?: string): HTMLElement {
  const hero = createUiSurface('div', 'race-finish-hero', 'dense')
  hero.append(element('h3', 'race-finish-outcome', outcome))
  if (time !== null) {
    const [seconds, fraction] = time.split('.')
    const value = element('strong', 'race-finish-time', seconds)
    if (fraction) value.append(element('span', '', `.${fraction}`))
    hero.append(value)
  }
  if (timingStatus) hero.append(element('p', 'cup-finish-timing-status', timingStatus))
  return hero
}
