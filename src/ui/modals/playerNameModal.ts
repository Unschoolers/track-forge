import { personalHash } from '@/application/progression/cloudProgress'
import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createAvatarPicker } from '@/ui/components/avatarPicker'
import { profileAvatarOptions } from '@/domain/progression/profileAvatars'
import { normalizeDisplayName } from '@/domain/track/trackCreator'

export function createPlayerNameModal(state: AppSnapshot, submit: (name: string, avatarId?: string | null) => void, close?: () => void, accountId?: string): HTMLElement {
  const editing = state.overlay.type === 'player-name' && state.overlay.returnTo !== undefined
  const frame = createModalFrame(
    editing ? 'Change player name' : 'Choose your player name',
    editing ? 'Your name appears on tracks and race standings.' : 'This is how other racers will see your track creations. You can change it later in Options.',
    editing ? close : undefined,
    'player-name-modal',
    'dismiss',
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
  let avatarDraft = state.overlay.type === 'player-name' ? state.overlay.avatarDraft ?? null : null
  const submitName = () => {
    if (saving) return
    if (!normalizeDisplayName(input.value)) {
      error.textContent = 'Use 2–24 letters, numbers or simple punctuation.'
      return
    }
    if (editing) submit(input.value)
    else submit(input.value, avatarDraft)
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); submitName() })
  form.append(label, input, error)
  if (!editing) {
    form.append(element('label', 'name-label', 'PROFILE AVATAR (OPTIONAL)'))
    form.append(createAvatarPicker(profileAvatarOptions(state.quests ?? state.preferences).filter(option => 'starterId' in option.portrait), avatarDraft, id => { avatarDraft = id }, saving))
  }
  frame.body.append(form)
  if (editing && accountId) {
    const idLabel = element('label', 'name-label', 'Track Forge Player ID')
    const id = element('input', 'name-input')
    id.id = 'trackforge-player-id'
    idLabel.htmlFor = id.id
    id.readOnly = true
    id.placeholder = 'Loading…'
    id.addEventListener('focus', () => id.select())
    form.append(idLabel, id)
    void personalHash(`trackforge:player-reference:v1:${accountId}`).then(hash => {
      id.value = `TF-${hash.slice(0, 24).toUpperCase()}`
      if (document.activeElement === id) id.select()
    }).catch(() => { id.placeholder = 'Player ID unavailable' })
  }
  if (editing && !accountId) frame.body.append(element('p', 'modal-subtitle', 'Connect your account in Profile to see your Track Forge Player ID.'))
  if (!editing) frame.body.append(element('p', 'modal-subtitle', 'Your saved tracks have been assigned to your player profile. Built-in tracks remain credited to Track Forge.'))
  const save = button(saving ? 'Checking name…' : editing ? 'Save name' : 'LET\'S RACE', 'confirm-player-name', submitName, 'button button-primary')
  save.disabled = saving
  frame.footer.append(save)
  return frame.overlay
}
