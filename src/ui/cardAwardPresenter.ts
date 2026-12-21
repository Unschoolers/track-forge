import type { AppSnapshot } from '@/application/appState'
import { cardRewardReveal } from '@/domain/progression/rewardReveal'
import { createRewardReveal } from './components/racerReveal'
import { createModalFrame } from './modals/modalFrame'
import type { UiControllerPort } from './uiHostPorts'
import '@/styles/card-award.css'

type CardAward = Extract<AppSnapshot['overlay'], { type: 'racer-reward' }>

export function renderCardAward(state: AppSnapshot, overlay: CardAward, controller: UiControllerPort) {
  const award = state.quests?.racerCards?.find(card => card.week === overlay.week)
  if (!award) return
  const frame = createModalFrame('Racer card earned', '', undefined, 'racer-reward-modal')
  frame.header.hidden = frame.footer.hidden = true
  const close = () => {
    controller.dispatch({ type: 'racer-card-revealed', week: overlay.week })
    controller.dispatch({ type: 'close-overlay' })
  }
  const reveal = createRewardReveal(cardRewardReveal(award), close, undefined, false, { fullscreen: true, neutral: false, celebration: true })
  frame.body.append(reveal)
  return frame.overlay
}
