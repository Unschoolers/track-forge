import { lookupFields, lookupPanel } from '../playerLookup'
import { button, element, selectWithOptions } from '@/ui/dom'
import type { RaceLookup } from './raceEvidence'
import { isVerifiedSource, RACE_SOURCE_OPTIONS } from './verifiedRaces'

function input(label: string, placeholder: string, max: number) {
  const field = element('input', 'admin-announcement-input')
  field.type = 'text'
  field.autocomplete = 'off'
  field.setAttribute('aria-label', label)
  field.placeholder = placeholder
  field.maxLength = max
  return field
}
export function raceSearch(initial: RaceLookup | undefined, load: () => void) {
  const root = lookupPanel('race', 'Find a race', 'Look up Career receipts or verified game records.')
  const form = element('form', 'admin-race-search')
  const fields = lookupFields('Player lookup by', initial)
  const source = selectWithOptions('admin-announcement-input', RACE_SOURCE_OPTIONS, 'Race evidence source')
  const course = input('Canonical course key', 'Course key (optional)', 64)
  const raceMode = selectWithOptions('admin-announcement-input',
    [['', 'All modes'], ['normal', 'Normal'], ['ghost', 'Ghost'], ['time-trial', 'Time trial']], 'Race mode')
  const raceId = input('Exact race ID', 'Race ID (optional)', 36)
  const search = button('Inspect races', 'admin-race-search', load, 'tf-menu-action tf-menu-action--primary')
  form.addEventListener('submit', event => { event.preventDefault(); load() })
  const advanced = element('details', 'admin-race-filters')
  advanced.append(element('summary', '', 'Filters and exact race ID'))
  const filters = element('div', 'admin-race-filter-grid')
  filters.append(course, raceMode, raceId)
  advanced.append(filters, element('p', 'admin-muted', 'Use the course key to filter by track. Track names won’t match.'))
  source.addEventListener('change', () => { advanced.hidden = source.value !== 'career' })
  form.append(fields.modes, fields.field, source, search, advanced)
  root.append(form)
  let selected = initial
  fields.field.addEventListener('input', () => { selected = undefined })
  fields.modes.addEventListener('click', () => {
    if (selected?.mode !== fields.mode) selected = undefined
  })
  function query() {
    const mode = fields.mode
    const value = fields.field.value.trim()
    const binding = selected?.mode === mode && selected.value === value ? selected.binding : undefined
    const lookup: RaceLookup = { mode, value, ...(binding ? { binding } : {}) }
    const verified = isVerifiedSource(source.value) ? source.value : undefined
    const id = verified ? '' : raceId.value.trim()
    return { lookup, id, source: verified, filters: verified ? {} : { ...(course.value.trim() ? { course: course.value.trim() } : {}),
      ...(raceMode.value ? { raceMode: raceMode.value } : {}) } }
  }
  function bind(lookup: RaceLookup, binding: string | undefined) {
    selected = { ...lookup, ...(binding ? { binding } : {}) }
  }
  function disable(disabled: boolean) {
    fields.disable(disabled)
    for (const field of [source, course, raceMode, raceId, search]) field.disabled = disabled
  }
  return { root, query, bind, disable }
}
