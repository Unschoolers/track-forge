import { saveJsonFile } from '@/infrastructure/export/trackExport'
import { normalizeDriftLayout } from '@/domain/race/driftLayouts'
import type { AppSnapshot, DriftDraft } from '@/application/appState'
import { driftLayout } from '@/application/editor/driftDraft'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export function driftExport(state: AppSnapshot, draft: DriftDraft) {
  const section = element('div', 'editor-drift-settings')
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
  section.append(save, status)
  return section
}
