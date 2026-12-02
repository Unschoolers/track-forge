import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { normalizeDisplayName } from '@/domain/track/trackCreator'

export function createPlayerNameModal(state: AppSnapshot, submit: (name: string) => void, close?: () => void): HTMLElement {
  const editing = state.overlay.type === 'player-name' && state.overlay.returnTo !== undefined
  const frame = createModalFrame(
    editing ? 'Change player name' : 'Choose your player name',
    editing ? 'Your name appears on tracks and race standings.' : 'This is how other racers will see your track creations. You can change it later in Options.',
    editing ? close : undefined,
    'player-name-modal',
  )
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'PLAYER NAME')
  label.htmlFor = 'player-name-input'
  const input = element('input', 'name-input')
  input.id = 'player-name-input'
  input.name = 'player-name'
  input.maxLength = 24
  input.autocomplete = 'off'
  input.placeholder = 'Enter your nickname'
  const saving = state.overlay.type === 'player-name' && state.overlay.saving === true
  input.value = (state.overlay.type === 'player-name' ? state.overlay.draft : undefined) ?? state.preferences?.displayName ?? ''
  input.disabled = saving
  const error = element('div', 'name-error', state.notice ?? '')
  error.setAttribute('role', 'alert')
  const submitName = () => {
    if (saving) return
    if (!normalizeDisplayName(input.value)) {
      error.textContent = 'Use 2–24 letters, numbers or simple punctuation.'
      return
    }
    submit(input.value)
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); submitName() })
  form.append(label, input, error)
  frame.body.append(form)
  if (!editing) frame.body.append(element('p', 'modal-subtitle', 'Your saved tracks have been assigned to your player profile. Built-in tracks remain credited to Track Forge.'))
  const save = button(saving ? 'Checking name…' : editing ? 'Save name' : 'LET\'S RACE', 'confirm-player-name', submitName, 'button button-primary')
  save.disabled = saving
  frame.footer.append(save)
  return frame.overlay
}
