import { button } from '@/ui/dom'
import { skipMenuClick } from '@/ui/menuSound'
import './rewardDismiss.css'

/** A keyboard-accessible cue on the artwork itself. The whole scene accepts the tap. */
export function rewardDismiss(action: string, activate: () => void) {
  const cue = button('Tap anywhere to continue', action, activate, 'reward-dismiss')
  cue.dataset.uiSurface = 'artwork'
  skipMenuClick(cue)
  return cue
}
