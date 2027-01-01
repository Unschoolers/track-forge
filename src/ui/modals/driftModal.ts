import type { AppSnapshot, DriftOverlay } from '@/application/appState'
import { sprint } from '@/domain/race/driftLayouts'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { MasteryResultPresenter } from '@/ui/components/masteryStars'
import { updateDriftVerification } from './driftResult'
import { createDriftSolo } from './driftSolo'
import '@/styles/drift.css'

export function createDriftModal(overlay: DriftOverlay, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>, close: () => void,
  existing?: HTMLElement, presenter = new MasteryResultPresenter()) {
  const modal = createDriftSolo(overlay, overlay.layout ?? sprint, controller, close, existing)
  const panel = modal.querySelector<HTMLElement>('.drift-verification')
  if (panel && overlay.result) updateDriftVerification(panel, overlay.result, presenter)
  return modal
}

export function renderDriftOverlay(state: AppSnapshot, controller: UiControllerPort, close: () => void, existing?: HTMLElement, presenter?: MasteryResultPresenter) {
  if (!state.driftAvailable) return undefined
  const { overlay } = state
  if (overlay.type === 'drift') return createDriftModal(overlay, controller, close, existing, presenter)
  return undefined
}

/** Retain the mounted setup only for the same course and visual session. */
export function refreshExistingDriftSetup(root: HTMLElement, previous: AppSnapshot | undefined, state: AppSnapshot, controller: UiControllerPort, presenter: MasteryResultPresenter): boolean {
  if (!previous || !state.driftAvailable || previous.mode !== state.mode ||
    previous.preferences.graphicsQuality !== state.preferences.graphicsQuality) return false
  if (state.overlay.type === 'drift' && state.overlay.result) {
    return refreshDriftResult(root, previous.overlay, state.overlay, presenter)
  }
  if (!sameDriftSetup(previous.overlay, state.overlay)) return false
  const existing = root.querySelector<HTMLElement>('.drift-solo')
  if (!existing) return false
  const close = () => controller.dispatch({ type: 'close-overlay' })
  return renderDriftOverlay(state, controller, close, existing, presenter) === existing
}

function refreshDriftResult(root: HTMLElement, before: AppSnapshot['overlay'], after: DriftOverlay, presenter: MasteryResultPresenter): boolean {
  if (before.type !== 'drift' || !before.result || !after.result || before.layout !== after.layout ||
    before.car !== after.car || before.result.elapsed !== after.result.elapsed || before.result.score !== after.result.score) return false
  const panel = root.querySelector<HTMLElement>('.drift-result .drift-verification')
  if (!panel) return false
  updateDriftVerification(panel, after.result, presenter)
  return true
}

function sameDriftSetup(previous: AppSnapshot['overlay'], next: AppSnapshot['overlay']): boolean {
  return previous.type === 'drift' && next.type === 'drift' && previous.solo === true && next.solo === true &&
    !previous.result && !next.result && previous.layout === next.layout && previous.course === next.course &&
    previous.source === next.source
}
