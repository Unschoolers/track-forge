import type { AppSnapshot, DriftOverlay } from '@/application/appState'
import { sprint } from '@/domain/race/driftLayouts'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { updateDriftVerification } from './driftResult'
import { createDriftSolo } from './driftSolo'
import '@/styles/drift.css'

export function createDriftModal(overlay: DriftOverlay, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>, close: () => void,
  existing?: HTMLElement) {
  return createDriftSolo(overlay, overlay.layout ?? sprint, controller, close, existing)
}

export function renderDriftOverlay(state: AppSnapshot, controller: UiControllerPort, close: () => void, existing?: HTMLElement) {
  if (!state.driftAvailable) return undefined
  const { overlay } = state
  if (overlay.type === 'drift') return createDriftModal(overlay, controller, close, existing)
  return undefined
}

/** Retain the mounted setup only for the same course and visual session. */
export function refreshExistingDriftSetup(root: HTMLElement, previous: AppSnapshot | undefined, state: AppSnapshot, controller: UiControllerPort): boolean {
  if (!previous || !state.driftAvailable || previous.mode !== state.mode ||
    previous.preferences.graphicsQuality !== state.preferences.graphicsQuality) return false
  if (state.overlay.type === 'drift' && state.overlay.result) {
    return refreshDriftResult(root, previous.overlay, state.overlay)
  }
  if (!sameDriftSetup(previous.overlay, state.overlay)) return false
  const existing = root.querySelector<HTMLElement>('.drift-solo')
  if (!existing) return false
  const close = () => controller.dispatch({ type: 'close-overlay' })
  return renderDriftOverlay(state, controller, close, existing) === existing
}

function refreshDriftResult(root: HTMLElement, before: AppSnapshot['overlay'], after: DriftOverlay): boolean {
  if (before.type !== 'drift' || !before.result || !after.result || before.layout !== after.layout ||
    before.car !== after.car || before.result.elapsed !== after.result.elapsed || before.result.score !== after.result.score) return false
  const panel = root.querySelector<HTMLElement>('.drift-result .drift-verification')
  if (!panel) return false
  updateDriftVerification(panel, after.result)
  return true
}

function sameDriftSetup(previous: AppSnapshot['overlay'], next: AppSnapshot['overlay']): boolean {
  return previous.type === 'drift' && next.type === 'drift' && previous.solo === true && next.solo === true &&
    !previous.result && !next.result && previous.layout === next.layout && previous.course === next.course &&
    previous.source === next.source
}
