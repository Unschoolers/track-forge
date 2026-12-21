import { GAME_NAME, isReservedPlayerName } from '@/domain/gameBrand'
import { personalHash } from '@/application/progression/cloudProgress'
import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createAvatarPicker } from '@/ui/components/avatarPicker'
import { profileAvatarOptions } from '@/domain/progression/profileAvatars'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { formatPlayerReference, playerReferenceInput } from '@/domain/progression/playerReference'

interface PlayerNameOptions {
  readonly accountId?: string | undefined
  readonly guest?: boolean
  readonly playOnline?: (() => void) | undefined
}

export function createPlayerNameModal(state: AppSnapshot, submit: (name: string, avatarId?: string | null) => void, close?: () => void, options: PlayerNameOptions = {}): HTMLElement {
  const editing = state.overlay.type === 'player-name' && state.overlay.returnTo !== undefined
  const onboarding = !state.preferences?.displayName && !editing
  const offerAvatar = onboarding && !options.guest
  const playOnline = onboarding ? options.playOnline : undefined
  const frame = createModalFrame(
    editing ? 'Change player name' : 'Choose your player name',
    playOnline ? 'Sign in with email in a new tab, or choose a name to race here.' :
      editing ? 'Your name appears on tracks and race standings.' : 'This is how other racers will see your track creations. You can change it later in Options.',
    editing ? close : undefined,
    'player-name-modal',
    'dismiss',
  )
  const form = element('form', 'name-form')
  const { label, input, saving } = createNameInput(state)
  const error = element('div', 'name-error', state.notice ?? '')
  error.setAttribute('role', 'alert')
  let avatarDraft = state.overlay.type === 'player-name' ? state.overlay.avatarDraft ?? null : null
  const submitName = () => submitPlayerName(input.value, {
    saving, onboarding: offerAvatar, avatarId: avatarDraft, currentName: state.preferences?.displayName,
  }, error, submit)
  form.addEventListener('submit', (event) => { event.preventDefault(); submitName() })
  form.append(label, input, error)
  if (offerAvatar) {
    form.append(element('label', 'name-label', 'PROFILE AVATAR (OPTIONAL)'))
    form.append(createAvatarPicker(profileAvatarOptions(state.quests ?? state.preferences).filter(option => 'starterId' in option.portrait), avatarDraft, id => { avatarDraft = id }, saving))
  }
  if (playOnline) {
    frame.body.append(button('Play online', 'player-name-play-online', playOnline, 'button button-secondary'))
  }
  frame.body.append(form)
  appendNameContext(frame.body, form, editing, options.accountId)
  const save = button(saving ? 'Checking name…' : editing ? 'Save name' : 'LET\'S RACE', 'confirm-player-name', submitName, 'button button-primary')
  save.disabled = saving
  frame.footer.append(save)
  return frame.overlay
}

function appendNameContext(body: HTMLElement, form: HTMLElement, editing: boolean, accountId: string | undefined): void {
  if (!editing) {
    body.append(element('p', 'modal-subtitle', `Your saved tracks have been assigned to your player profile. Built-in tracks remain credited to ${GAME_NAME}.`))
    return
  }
  if (accountId) appendPlayerId(form, accountId)
  else body.append(element('p', 'modal-subtitle', `Connect your account in Profile to see your ${GAME_NAME} Player ID.`))
}

function appendPlayerId(form: HTMLElement, accountId: string): void {
  const label = element('label', 'name-label', `${GAME_NAME} Player ID`)
  const id = element('input', 'name-input')
  id.id = 'trackforge-player-id'
  label.htmlFor = id.id
  id.readOnly = true
  id.placeholder = 'Loading…'
  id.addEventListener('focus', () => id.select())
  form.append(label, id)
  void personalHash(playerReferenceInput(accountId)).then(hash => {
    id.value = formatPlayerReference(hash)
    if (document.activeElement === id) id.select()
  }).catch(() => { id.placeholder = 'Player ID unavailable' })
}

function submitPlayerName(name: string, options: { saving: boolean; onboarding: boolean; avatarId: string | null; currentName: string | undefined }, error: HTMLElement, submit: (name: string, avatarId?: string | null) => void): void {
  if (options.saving) return
  const normalized = normalizeDisplayName(name)
  if (!normalized) {
    error.textContent = 'Use 2–24 letters, numbers or simple punctuation.'
    return
  }
  const key = normalized.normalize('NFKC').toLowerCase()
  if (isReservedPlayerName(key) && key !== options.currentName?.normalize('NFKC').toLowerCase()) {
    error.textContent = 'That player name is reserved. Choose another.'
    return
  }
  if (options.onboarding) submit(name, options.avatarId)
  else submit(name)
}

function createNameInput(state: AppSnapshot): { label: HTMLLabelElement; input: HTMLInputElement; saving: boolean } {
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
  return { label, input, saving }
}
