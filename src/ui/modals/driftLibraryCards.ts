import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { SavedDriftCourse } from '@/application/ports/driftCourseStore'
import { DEFAULT_DRIFT_ENVIRONMENT } from '@/domain/race/driftAppearance'
import { circuit, road, sprint, type Layout } from '@/domain/race/driftLayouts'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { iconAction } from '@/ui/components/trackActionButton'
import { createTrackSummary } from '@/ui/components/trackSummary'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { describeDrift, presetTitle } from './driftSolo'

export type DriftDispatch = (command: Extract<AppCommand, {
  type: 'choose-drift-course' | 'new-drift-course' | 'delete-drift-course'
}>) => void

export interface DriftEntry {
  readonly name: string
  readonly layout: Layout
  readonly course?: SavedDriftCourse
}

const practice = [sprint, circuit].map(layout => ({ layout, name: presetTitle(layout) }))

/** Private courses are only presentation rows, never regular Track IDs or ghost candidates. */
export function driftEntries(state: AppSnapshot, dispatch?: DriftDispatch): readonly DriftEntry[] {
  if (!dispatch || !state.driftLibrary || !state.driftAvailable || state.mode !== 'home') return []
  if (state.overlay.type !== 'track-library' || !['race', 'edit'].includes(state.overlay.purpose)) return []
  return [...state.driftLibrary.courses.map(course => ({ course, name: course.name, layout: course.layout })), ...practice]
}

export function driftEnvironment(entry: DriftEntry) {
  return entry.layout.environmentId ?? DEFAULT_DRIFT_ENVIRONMENT
}

// Redrawing the filtered page should not rebuild geometry for unchanged layouts.
const paths = new WeakMap<Layout, ReturnType<typeof road>>()
function previewPath(layout: Layout) {
  const cached = paths.get(layout)
  if (cached) return cached
  const path = road(layout)
  paths.set(layout, path)
  return path
}

export function createDriftCard(entry: DriftEntry, dispatch: DriftDispatch, race: boolean) {
  const { course, layout, name } = entry
  const card = createUiSurface('article', 'track-card drift-course-card')
  const action = course ? `drift-open-${course.id}` : `drift-new-${layout.routeKind === 'circuit' ? 'circuit' : 'sprint'}`
  const select = button('', action, () => {
    if (course) dispatch({ type: 'choose-drift-course', id: course.id })
    else dispatch({ type: 'new-drift-course', route: layout.routeKind })
  }, 'track-card-select')
  const detail = describeDrift(layout)
  select.setAttribute('aria-label', `${race ? 'Open' : 'Edit'} ${name}, ${detail}, ${course ? 'Drift' : 'Drift practice'}`)
  const badge = element('span', 'drift-card-label', 'Drift')
  badge.prepend(createRaceIcon('drift', 'library-mode-icon'))
  const summary = createTrackSummary({ path: previewPath(layout), firstPoint: layout.points[0],
    title: name, author: detail, environmentId: driftEnvironment(entry) })
  if (!course) summary.copy.append(element('span', 'track-card-medal', 'Practice'))
  select.append(badge, summary.preview, summary.copy)
  card.append(select)
  if (course) appendDelete(card, select, course, dispatch)
  return card
}

function appendDelete(card: HTMLElement, select: HTMLButtonElement, course: SavedDriftCourse, dispatch: DriftDispatch) {
  const { name, id } = course
  const remove = iconAction('Delete', 'delete', `drift-remove-${id}`, () => {
    const confirm = element('div', 'drift-delete-confirm')
    const cancel = createMenuAction('Cancel', 'drift-cancel-delete', () => {
      confirm.replaceWith(select, remove)
      remove.focus()
    })
    const erase = button('Delete', 'drift-confirm-delete', () => dispatch({ type: 'delete-drift-course', id }), 'button button-danger')
    confirm.append(element('strong', undefined, `Delete “${name}” from this device?`), cancel, erase)
    remove.remove()
    select.replaceWith(confirm)
    cancel.focus()
  }, 'danger')
  remove.setAttribute('aria-label', `Delete ${name}`)
  card.append(remove)
}
