import { button, createUiSurface, element } from '@/ui/dom'
import type { RaceLookup } from './raceEvidence'

function input(label: string, placeholder: string, max: number) {
  const field = element('input', 'admin-announcement-input')
  field.type = 'text'
  field.autocomplete = 'off'
  field.setAttribute('aria-label', label)
  field.placeholder = placeholder
  field.maxLength = max
  return field
}
function select(label: string, options: readonly (readonly [string, string])[]) {
  const field = element('select', 'admin-announcement-input')
  field.setAttribute('aria-label', label)
  for (const [value, text] of options) {
    const option = element('option', '', text)
    option.value = value
    field.append(option)
  }
  return field
}
export function raceSearch(initial: RaceLookup | undefined, load: () => void) {
  const root = createUiSurface('section', 'admin-case', 'dense')
  const form = element('form', 'admin-race-search')
  const mode = select('Player lookup by', [['name', 'Exact display name'], ['id', 'Numeric account ID']])
  const value = input('Player display name or ID', 'Player display name or ID', 128)
  const course = input('Canonical course key', 'Course key (optional)', 64)
  const raceMode = select('Race mode', [['', 'All modes'], ['normal', 'Normal'], ['ghost', 'Ghost'], ['time-trial', 'Time trial']])
  const raceId = input('Exact race ID', 'Race ID (optional)', 36)
  if (initial) { mode.value = initial.mode; value.value = initial.value }
  const search = button('Inspect races', 'admin-race-search', load, 'tf-menu-action tf-menu-action--primary')
  form.addEventListener('submit', event => { event.preventDefault(); load() })
  form.append(mode, value, course, raceMode, raceId, search)
  root.append(form, element('p', 'admin-muted', 'Read-only · exact player lookup · canonical course key, not track name'))
  function query() {
    const lookup = { mode: mode.value, value: value.value.trim() }
    const id = raceId.value.trim()
    return { lookup, id, filters: { ...(course.value.trim() ? { course: course.value.trim() } : {}),
      ...(raceMode.value ? { raceMode: raceMode.value } : {}) } }
  }
  function disable(disabled: boolean) {
    for (const field of [mode, value, course, raceMode, raceId, search]) field.disabled = disabled
  }
  return { root, query, disable }
}
