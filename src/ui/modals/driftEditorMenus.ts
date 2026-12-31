import { saveJsonFile } from '@/infrastructure/export/trackExport'
import { normalizeDriftLayout } from '@/domain/race/driftLayouts'
import type { AppSnapshot, DriftDraft } from '@/application/appState'
import { driftLayout } from '@/application/editor/driftDraft'
import { CAR_SPECS } from '@/domain/config'
import { CAR_IDS } from '@/domain/model'
import { element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'
import type { UiControllerPort } from '@/ui/uiHostPorts'

type Controller = Pick<UiControllerPort, 'dispatch'>

export function driftSettings(state: AppSnapshot, draft: DriftDraft, controller: Controller) {
  const cars = CAR_IDS.map(value => ({ value, label: CAR_SPECS[value].name }))
  const picker = createMenuChoices('Test car', cars, draft.car, car => controller.dispatch({ type: 'select-drift-car', car }))
  const section = element('div', 'editor-drift-settings')
  section.append(picker.element)
  if (state.cupPracticeAllowed) appendDriftExport(section, state, draft)
  return section
}

function appendDriftExport(parent: HTMLElement, state: AppSnapshot, draft: DriftDraft) {
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const save = createMenuAction('Export for Cup Studio', 'drift-export-cup', () => { void exportCourse() })
  async function exportCourse() {
    save.disabled = true
    try {
      const layout = normalizeDriftLayout(driftLayout(state, draft))
      const name = state.currentTrack?.name ?? 'Drift'
      const saved = await saveJsonFile({ filename: 'drift-course.json', content: JSON.stringify({ name, layout }) })
      status.textContent = saved ? 'Drift course exported.' : ''
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not export the Drift course.'
    } finally { save.disabled = false }
  }
  parent.append(save, status)
}
