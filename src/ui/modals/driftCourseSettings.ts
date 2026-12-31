import type { SavedDriftCourse } from '@/application/ports/driftCourseStore'
import { MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, type Layout } from '@/domain/race/driftLayouts'
import { MAX_RACE_LAPS } from '@/domain/race/raceLaps'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

const NAME_LENGTH = 32
interface SettingsActions {
  readonly save: (name: string, copy: boolean) => void
  readonly apply: (seconds: number, laps: number) => void
  readonly reset: () => void
  readonly close: () => void
}

function field(label: string, min: number, max: number) {
  const wrapper = element('label', 'name-label', label)
  const input = element('input', 'name-input')
  input.type = 'number'
  input.inputMode = 'numeric'
  input.required = true
  input.min = String(min)
  input.max = String(max)
  wrapper.append(input)
  return { wrapper, input }
}

export function driftRuleFields() {
  const time = field('Time limit (s)', MIN_DRIFT_SECONDS, MAX_DRIFT_SECONDS)
  const laps = field('Laps', 1, MAX_RACE_LAPS)
  const rules = element('div', 'drift-course-rules')
  rules.append(time.wrapper, laps.wrapper)
  function show(layout: Layout) {
    laps.wrapper.hidden = layout.routeKind !== 'circuit'
    laps.input.value = String(layout.laps)
    time.input.value = String(layout.seconds)
  }
  return { rules, time, laps, show }
}

export function driftCourseSettings(course: SavedDriftCourse | undefined, actions: SettingsActions, asCopy = false) {
  const form = element('form', 'drift-course-settings name-form')
  const title = element('label', 'name-label', 'Course name')
  const name = element('input', 'name-input')
  name.maxLength = NAME_LENGTH
  name.placeholder = 'Name your course'
  name.value = asCopy ? '' : course?.name ?? ''
  name.addEventListener('input', () => name.setCustomValidity(''))
  title.append(name)
  const { rules, time, laps, show } = driftRuleFields()
  const reset = createMenuAction('Reset layout', 'drift-reset', actions.reset)
  const apply = () => actions.apply(time.input.valueAsNumber, laps.input.valueAsNumber)
  function save(copy: boolean) {
    const duplicate = copy && course?.name.toLowerCase() === name.value.trim().toLowerCase()
    name.setCustomValidity(duplicate ? 'Choose a new name for this copy.' : '')
    if (!name.value.trim()) name.setCustomValidity('Enter a course name to save.')
    if (!form.reportValidity()) return
    apply()
    actions.save(name.value, copy)
  }
  form.addEventListener('submit', event => { event.preventDefault(); save(asCopy) })
  const store = createMenuAction(asCopy ? 'Save a copy' : 'Save course', 'drift-save', () => save(asCopy), 'primary')
  const done = createMenuAction('Apply', 'drift-apply', () => {
    name.setCustomValidity('')
    if (!form.reportValidity()) return
    apply()
    actions.close()
  })
  const options = element('div', 'drift-course-rules')
  options.append(reset)
  if (course && !asCopy) options.append(createMenuAction('Save a copy', 'drift-save-copy', () => save(true)))
  form.append(title, rules, options)
  return { form, done, store, show }
}
