import type { AppSnapshot } from '@/application/appState'
import { createCareerModal } from '@/ui/modals/careerModal'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { createUiSurface } from '@/ui/dom'
import type { PlayVictoryFireworks } from '@/ui/components/victoryCelebration'
import type { UiControllerPort } from './uiHostPorts'

/** Owns the Career dialog and the once-per-confirmed-receipt celebration. */
export class CareerPresenter {
  private playedReward: AppSnapshot['careerRedemption']

  render(state: AppSnapshot, controller: Pick<UiControllerPort, 'dispatch'>, close: () => void): HTMLElement | undefined {
    const { overlay, career, careerRedemption: receipt } = state
    if (overlay.type !== 'career' || !career || career.owner !== overlay.owner) return undefined
    const modal = createCareerModal(career, state.careerMastery, overlay.tab, {
      close, select: tab => controller.dispatch({ type: 'select-career-tab', tab }),
      claim: level => controller.dispatch({ type: 'claim-driver-level', level }),
      refresh: () => controller.dispatch({ type: 'refresh-career' }),
      race: trackId => controller.dispatch({ type: 'race-mastery-challenge', trackId }),
    })
    if (receipt?.owner === career.owner) {
      const card = modal.querySelector<HTMLElement>('.modal-card')
      if (card) card.inert = true
      modal.classList.add('career-reveal')
      modal.append(createPaintRewardReveal(receipt.paints, () => controller.dispatch({ type: 'dismiss-career-reward' }),
        { source: `Career · Level ${receipt.level}` }))
    }
    return modal
  }

  attach(overlay: HTMLElement | undefined, state: AppSnapshot, previous: AppSnapshot['overlay']['type'], play: PlayVictoryFireworks | undefined): (() => void) | undefined {
    if (!overlay || state.overlay.type !== 'career') return undefined
    const receipt = state.careerRedemption
    if (!receipt) {
      if (previous !== 'career') {
        const target = overlay.querySelector<HTMLElement>('.career-node[data-featured="true"]')
        target?.scrollIntoView?.({ block: 'nearest' })
      }
      return undefined
    }
    if (receipt === this.playedReward) return undefined
    this.playedReward = receipt
    if (!play || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return undefined
    const panel = overlay.querySelector<HTMLElement>('.paint-reward-reveal')
    if (!panel) return undefined
    const layer = createUiSurface('div', 'career-fireworks', 'live')
    layer.setAttribute('aria-hidden', 'true')
    panel.prepend(layer)
    const stop = play(layer, state.preferences.graphicsQuality ?? 'medium')
    return () => { stop(); layer.remove() }
  }

  canReuse(previous: AppSnapshot | undefined, state: AppSnapshot, root: HTMLElement): boolean {
    return Boolean(previous?.overlay.type === 'career' && state.overlay.type === 'career' && state.careerRedemption &&
      previous.careerRedemption === state.careerRedemption && previous.overlay.owner === state.overlay.owner &&
      root.querySelector('.career-reveal'))
  }
}

