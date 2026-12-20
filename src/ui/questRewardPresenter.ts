import type { AppSnapshot } from '@/application/appState'
import type { PaintReward } from '@/domain/progression/carPaint'
import { createPaintRewardReveal } from './components/paintRewardReveal'

const sources = { daily: 'Daily quest', weekly: 'Weekly quest', mixed: 'Quest rewards', live: 'Live event' }

/** Keep the committed quest view visible but inert behind its receipt. */
export class QuestRewardPresenter {
  private receipt?: readonly PaintReward[] | undefined

  reset(): void { this.receipt = undefined }

  update(previous: AppSnapshot | undefined, state: AppSnapshot): void {
    if (state.overlay.type !== 'quests' || previous?.profileAvatarAccount !== state.profileAvatarAccount ||
      previous?.quests?.source !== state.quests?.source) this.reset()
    if (state.overlay.type === 'quests' && state.questRedemption && previous?.questRedemption !== state.questRedemption) {
      this.receipt = state.questRedemption
    }
  }

  showing(previous: AppSnapshot | undefined, state: AppSnapshot, root: HTMLElement): boolean {
    return this.receipt !== undefined && previous?.questRedemption === this.receipt &&
      previous.overlay === state.overlay && Boolean(root.querySelector('.quests-modal .paint-reward-reveal'))
  }

  attach(modal: HTMLElement, state: AppSnapshot, restore: () => void): HTMLElement {
    if (state.overlay.type !== 'quests' || !this.receipt?.length) return modal
    const source = sources[state.questRedemptionSource ?? state.overlay.period ?? 'mixed']
    const card = modal.querySelector<HTMLElement>('.modal-card')
    if (card) card.inert = true
    modal.append(createPaintRewardReveal(this.receipt, () => {
      this.reset()
      restore()
    }, { source }))
    return modal
  }
}
