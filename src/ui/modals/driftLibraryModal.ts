import { opensDriftSolo } from '@/application/appState'
import type { AppCommand, AppSnapshot, DriftLibraryOverlay } from '@/application/appState'
import type { SavedDriftCourse } from '@/application/ports/driftCourseStore'
import { circuit, road, sprint, type Layout } from '@/domain/race/driftLayouts'
import { iconAction } from '@/ui/components/trackActionButton'
import { createTrackSummary } from '@/ui/components/trackSummary'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { createDriftGarageModal } from './driftGarageModal'
import { describeDrift, presetTitle } from './driftSolo'
import { DEFAULT_DRIFT_ENVIRONMENT } from '@/domain/race/driftAppearance'
import { createDriftRules, createDriftTools } from './driftEditorMenus'
import { createDriftModal } from './driftModal'
import { createModalFrame } from './modalFrame'

type Dispatch = (command: AppCommand) => void

export function renderDriftOverlay(state: AppSnapshot, controller: UiControllerPort, close: () => void) {
  if (!state.driftAvailable) return undefined
  const { overlay } = state
  switch (overlay.type) {
    case 'drift-save': return state.driftEditor && createDriftRules(state, state.driftEditor, controller, close)
    case 'drift-tools': return state.driftEditor && createDriftTools(state, state.driftEditor, controller, close)
    case 'drift': return createDriftModal(overlay, controller, close)
    case 'drift-garage': return createDriftGarageModal(overlay, controller, close)
    case 'drift-library': return createDriftLibraryModal(overlay, command => controller.dispatch(command), close)
    default: return undefined
  }
}

function courseCard(layout: Layout, title: string, action: string, open: () => void) {
  const card = createUiSurface('article', 'track-card drift-course-card')
  const select = button('', action, open, 'track-card-select')
  select.setAttribute('aria-label', `Open ${title}, ${describeDrift(layout)}`)
  const summary = createTrackSummary({ path: road(layout), firstPoint: layout.points[0],
    title, author: describeDrift(layout), environmentId: layout.environmentId ?? DEFAULT_DRIFT_ENVIRONMENT })
  select.append(summary.preview, summary.copy)
  card.append(select)
  return { card, select }
}

function savedCard(course: SavedDriftCourse, dispatch: Dispatch) {
  const { name, layout, id } = course
  const { card, select } = courseCard(layout, name, `drift-open-${id}`, () => dispatch({ type: 'choose-drift-course', id }))
  const confirm = element('div', 'drift-delete-confirm')
  const remove = iconAction('Delete', 'delete', `drift-remove-${id}`, () => {
    card.replaceChildren(confirm)
    cancel.focus()
  }, 'danger')
  remove.setAttribute('aria-label', `Delete ${name}`)
  const cancel = createMenuAction('Cancel', 'drift-cancel-delete', () => {
    card.replaceChildren(select, remove)
    remove.focus()
  })
  const erase = button('Delete', 'drift-confirm-delete', () => dispatch({ type: 'delete-drift-course', id }), 'button button-danger')
  confirm.append(element('strong', undefined, `Delete “${name}” from this device?`), cancel, erase)
  card.append(remove)
  return card
}

export function createDriftLibraryModal(library: DriftLibraryOverlay, dispatch: Dispatch, close: () => void) {
  const solo = opensDriftSolo(library)
  const subtitle = solo ? 'Choose a course for a solo run.' : 'Choose a course to drive or edit.'
  const frame = createModalFrame('Drift courses', subtitle, close, 'track-library-modal drift-library')
  const list = element('div', 'track-list')
  for (const course of library.courses) list.append(savedCard(course, dispatch))
  if (library.courses.length) frame.body.append(element('h3', 'name-label', 'On this device'), list)
  const presets = element('div', 'track-list')
  presets.append(courseCard(sprint, presetTitle(sprint), 'drift-new-sprint', () =>
    dispatch({ type: 'new-drift-course', route: 'point-to-point' })).card,
  courseCard(circuit, presetTitle(circuit), 'drift-new-circuit', () => dispatch({ type: 'new-drift-course', route: 'circuit' })).card)
  frame.body.append(element('h3', 'name-label', solo ? 'Practice courses' : 'Start from a layout'), presets)
  frame.footer.append(
    createMenuAction('Draw sprint', 'drift-draw-sprint', () => dispatch({ type: 'draw-drift-course', route: 'point-to-point' })),
    createMenuAction('Draw circuit', 'drift-draw-circuit', () => dispatch({ type: 'draw-drift-course', route: 'circuit' })),
  )
  return frame.overlay
}
