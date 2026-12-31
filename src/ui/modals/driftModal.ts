import { createDriftRules, createDriftTools } from './driftEditorMenus'
import type { AppSnapshot, DriftOverlay } from '@/application/appState'
import { sprint } from '@/domain/race/driftLayouts'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { createDriftSolo } from './driftSolo'
import '@/styles/drift.css'

const panels = new WeakMap<DriftOverlay, HTMLElement>()

export function createDriftModal(overlay: DriftOverlay, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>, close: () => void) {
  const previous = panels.get(overlay)
  if (previous) return previous
  const panel = createDriftSolo(overlay, overlay.layout ?? sprint, controller, close)
  panels.set(overlay, panel)
  return panel
}

export function renderDriftOverlay(state: AppSnapshot, controller: UiControllerPort, close: () => void) {
  if (!state.driftAvailable) return undefined
  const { overlay } = state
  switch (overlay.type) {
    case 'drift-save': return state.driftEditor && createDriftRules(state, state.driftEditor, controller, close)
    case 'drift-tools': return state.driftEditor && createDriftTools(state, state.driftEditor, controller, close)
    case 'drift': return createDriftModal(overlay, controller, close)
    default: return undefined
  }
}
