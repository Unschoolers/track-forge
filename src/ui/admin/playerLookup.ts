import { button, createUiSurface, element } from '@/ui/dom'
import type { RaceLookup } from './races/raceEvidence'
import './playerLookup.css'

export function lookupPanel(kind: 'player' | 'race', title: string, description: string) {
  const panel = createUiSurface('section', `admin-lookup admin-${kind}-lookup`, 'dense')
  panel.setAttribute('aria-label', title)
  const hero = createUiSurface('div', 'admin-lookup-art', 'artwork')
  hero.append(element('h2', '', title), element('p', 'admin-muted', description))
  panel.append(hero)
  return panel
}

export function lookupFields(label: string, initial?: RaceLookup) {
  const field = element('input', 'admin-announcement-input')
  field.type = 'text'
  field.enterKeyHint = 'search'
  field.autocapitalize = 'none'
  field.spellcheck = false
  field.autocomplete = 'off'
  field.maxLength = 128
  field.setAttribute('aria-label', 'Player display name or ID')
  const modes = createUiSurface('div', 'admin-category admin-lookup-modes')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', label)
  let mode: RaceLookup['mode'] = 'name'
  const name = button('Display name', 'admin-lookup-name', () => select('name'), 'tf-menu-action')
  const id = button('Account ID', 'admin-lookup-id', () => select('id'), 'tf-menu-action')
  modes.append(name, id)
  function select(next: RaceLookup['mode']) {
    mode = next
    name.setAttribute('aria-pressed', String(mode === 'name'))
    id.setAttribute('aria-pressed', String(mode === 'id'))
    field.inputMode = mode === 'id' ? 'numeric' : 'text'
    field.placeholder = mode === 'name' ? 'Exact display name' : 'Numeric account ID'
  }
  function setLookup(lookup: RaceLookup) {
    select(lookup.mode)
    field.value = lookup.value
  }
  function disable(disabled: boolean) {
    name.disabled = id.disabled = field.disabled = disabled
  }
  setLookup(initial ?? { mode, value: '' })
  return { field, modes, setLookup, disable, get mode() { return mode } }
}
