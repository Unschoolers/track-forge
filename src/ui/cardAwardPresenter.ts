import type { AppSnapshot } from '@/application/appState'
import { cardRewardReveal } from '@/domain/progression/rewardReveal'
import { winterCard, winterCardReveal } from '@/domain/progression/winterCards'
import { createRewardReveal } from './components/racerReveal'
import { showPublishedFraming, type ReadFraming } from './components/seasonCardScene'
import { createModalFrame } from './modals/modalFrame'
import type { UiControllerPort } from './uiHostPorts'
import '@/styles/card-award.css'

type CardAward = Extract<AppSnapshot['overlay'], { type: 'season-reward' | 'racer-reward' }>

function awardFor(state: AppSnapshot, overlay: CardAward) {
  if (overlay.type === 'season-reward') {
    const card = winterCard(overlay.outfitId)
    if (!card || !state.quests?.ownedOutfits?.includes(card.outfitId)) return
    return winterCardReveal(card.car, card.rarity, false)
  }
  const award = state.quests?.racerCards?.find(card => card.week === overlay.week)
  return award && cardRewardReveal(award)
}

export function renderCardAward(state: AppSnapshot, overlay: CardAward, controller: UiControllerPort, framing?: ReadFraming) {
  const reward = awardFor(state, overlay)
  if (!reward) return
  const frame = createModalFrame('Racer card earned', '', undefined, 'racer-reward-modal')
  frame.header.hidden = frame.footer.hidden = true
  const close = () => {
    if (overlay.type === 'racer-reward') controller.dispatch({ type: 'racer-card-revealed', week: overlay.week })
    controller.dispatch({ type: 'close-overlay' })
  }
  const reveal = createRewardReveal(reward, close, undefined, true, { fullscreen: true, neutral: false, celebration: true })
  frame.body.append(reveal)
  if (overlay.type === 'season-reward') showPublishedFraming(reveal, framing)
  return frame.overlay
}
