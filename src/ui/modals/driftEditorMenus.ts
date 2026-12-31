import type { AppSnapshot, DriftDraft } from '@/application/appState'
import { driftLayout } from '@/application/editor/driftDraft'
import { CAR_SPECS } from '@/domain/config'
import { CAR_IDS } from '@/domain/model'
import { element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { environmentSettings } from './editorMenuModal'
import { driftCourseSettings } from './driftCourseSettings'
import { createModalFrame } from './modalFrame'

type Controller = Pick<UiControllerPort, 'dispatch'>

export function createDriftRules(state: AppSnapshot, draft: DriftDraft, controller: Controller, close: () => void) {
  const copy = state.overlay.type === 'drift-save' && state.overlay.copy
  const error = state.notice ?? draft.issue
  const frame = createModalFrame('Save Drift course', error ?? 'Private · On this device', close, 'drift-modal editing-rules')
  const settings = driftCourseSettings(draft.course, {
    close,
    apply: (seconds, laps) => controller.dispatch({ type: 'set-drift-rules', seconds, laps }),
    reset: () => controller.dispatch({ type: 'reset-drift' }),
    save: (name, duplicate) => controller.dispatch({ type: 'save-drift-course', name, copy: duplicate }),
  }, copy)
  settings.show(driftLayout(state, draft))
  frame.body.append(settings.form)
  frame.footer.append(settings.done, settings.store)
  return frame.overlay
}

export function createDriftTools(state: AppSnapshot, draft: DriftDraft, controller: Controller, close: () => void) {
  const frame = createModalFrame('Drift', 'Course and test drive', close, 'drift-modal editing-rules editor-menu-modal')
  const cars = CAR_IDS.map(value => ({ value, label: CAR_SPECS[value].name }))
  const picker = createMenuChoices('Test car', cars, draft.car, car => controller.dispatch({ type: 'select-drift-car', car }))
  const section = element('div', 'drift-options')
  section.append(picker.element)
  frame.body.append(environmentSettings(state.editor.environmentId, environmentId =>
    controller.dispatch({ type: 'editor', command: { type: 'set-environment', environmentId } })), section)
  frame.footer.append(createMenuAction('Open', 'drift-open-track', () => controller.dispatch({ type: 'open-track-library', purpose: 'edit' })),
    createMenuAction('Done', 'drift-done', close, 'primary'))
  return frame.overlay
}
