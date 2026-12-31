import type { DriftOverlay } from '@/application/appState'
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
