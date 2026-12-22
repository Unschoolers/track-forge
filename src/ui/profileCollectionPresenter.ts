import { createTopperSelectionModal, refreshTopperSelectionModal } from '@/ui/modals/topperSelectionModal'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createAvatarSelectionModal, refreshAvatarSelectionModal } from '@/ui/modals/avatarSelectionModal'
import { createRacerCollectionModal, refreshRacerCollectionModal } from '@/ui/modals/racerCollectionModal'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'

export function isProfileCollectionOverlay(overlay: AppSnapshot['overlay']): boolean {
  return overlay.type === 'profile-avatar' || overlay.type === 'profile-topper' || overlay.type === 'racer-collection'
}

/** Retain unsaved avatar choice and open reward reveals only for the same account. */
export class ProfileCollectionPresenter {
  private owner: string | undefined
  private epoch: number | undefined

  refresh(previous: AppSnapshot | undefined, state: AppSnapshot, cloud: CloudProgressPort | undefined, root: HTMLElement): boolean {
    if (previous?.overlay.type !== state.overlay.type || previous.mode !== state.mode ||
        previous.preferences.graphicsQuality !== state.preferences.graphicsQuality ||
        this.owner !== (state.profileAvatarAccount ?? cloud?.snapshot()?.userId) || this.epoch !== cloud?.accountEpoch?.()) return false
    if (state.overlay.type === 'profile-topper') {
      const modal = root.querySelector<HTMLElement>('.topper-selection-modal')
      return Boolean(modal && refreshTopperSelectionModal(modal, state))
    }
    if (state.overlay.type === 'profile-avatar') {
      const modal = root.querySelector<HTMLElement>('.avatar-selection-modal')
      return Boolean(modal && refreshAvatarSelectionModal(modal, state))
    }
    if (state.overlay.type === 'racer-collection') {
      const modal = root.querySelector<HTMLElement>('.racer-collection-modal')
      return Boolean(modal && refreshRacerCollectionModal(modal, state.quests, state.notice))
    }
    return false
  }

  render(state: AppSnapshot, controller: UiControllerPort, cloud: CloudProgressPort | undefined, close: () => void, readCardFraming?: UiRuntime['readCardFraming']): HTMLElement {
    this.owner = state.profileAvatarAccount ?? cloud?.snapshot()?.userId
    this.epoch = cloud?.accountEpoch?.()
    if (state.overlay.type === 'profile-topper') return createTopperSelectionModal(state, identity =>
      controller.dispatch({ type: 'set-profile-topper', identity }), close)
    if (state.overlay.type === 'profile-avatar') return createAvatarSelectionModal(state, avatarId =>
      controller.dispatch({ type: 'set-profile-avatar', avatarId }), close)
    return createRacerCollectionModal(state.quests, {
      close, readCardFraming, readHistory: cloud?.progressionHistory?.bind(cloud),
      outfit: (car, outfitId, revealWeek) => controller.dispatch({ type: 'select-cloud-outfit', car, outfitId, ...(revealWeek === undefined ? {} : { revealWeek }) }),
      revealCard: week => controller.dispatch({ type: 'racer-card-revealed', week }),
    }, state.notice)
  }
}
