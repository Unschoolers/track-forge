import { element } from '@/ui/dom'
import type { RaceLookup } from './races/raceEvidence'

export function lookupFields(label: string, initial?: RaceLookup) {
  const field = element('input', 'admin-announcement-input')
  field.type = 'text'
  field.enterKeyHint = 'search'
  field.autocapitalize = 'none'
  field.spellcheck = false
  field.autocomplete = 'off'
  field.maxLength = 128
  field.setAttribute('aria-label', 'Player display name or ID')
  const mode = element('select', 'admin-announcement-input')
  mode.setAttribute('aria-label', label)
  for (const [value, text] of [['name', 'Display name'], ['id', 'Numeric account ID']] as const) {
    const option = element('option', '', text)
    option.value = value
    mode.append(option)
  }
  if (initial) { mode.value = initial.mode; field.value = initial.value }
  function updateMode() {
    field.inputMode = mode.value === 'id' ? 'numeric' : 'text'
    field.placeholder = mode.value === 'name' ? 'Exact display name' : 'Numeric account ID'
  }
  mode.addEventListener('change', updateMode)
  updateMode()
  return { field, mode }
}
