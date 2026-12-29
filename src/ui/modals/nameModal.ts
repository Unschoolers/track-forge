import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { TrackTagId } from '@/domain/track/trackDiscovery'

import { createTagPicker } from '@/ui/components/trackTags'

export function createNameModal(
  state: AppSnapshot,
  actions: {
    readonly close: () => void
    readonly submit: (name: string, tags: readonly TrackTagId[]) => void
  },
): HTMLElement {
  if (state.overlay.type !== 'track-name') {
    throw new Error('Name dialog requires a track-name overlay')
  }
  const renaming = state.overlay.purpose === 'rename'
  const firstSave = state.overlay.purpose === 'first-save'
  const tags = new Set<TrackTagId>(firstSave ? state.currentTrack?.tags ?? [] : [])
  const frame = createModalFrame(
    renaming ? 'Rename track' : state.overlay.purpose === 'save-as' ? 'Save track as' : 'Name your new track',
    'Track names are required and must be unique.',
    actions.close,
    'track-name-modal',
    'dismiss',
  )
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'TRACK NAME')
  label.htmlFor = 'track-name-input'
  const input = element('input', 'name-input')
  input.id = 'track-name-input'
  input.name = 'track-name'
  input.maxLength = 32
  input.autocomplete = 'off'
  input.placeholder = 'Example: Midnight Harbor'
  input.value = renaming
    ? (state.currentTrack?.name ?? '')
    : state.overlay.purpose === 'save-as'
      ? `${(state.currentTrack?.name ?? 'Track').slice(0, 27)} Copy`.slice(0, 32)
      : ''
  const error = element('div', 'name-error', state.notice ?? '')
  error.setAttribute('role', 'alert')
  const submit = (): void => actions.submit(input.value, [...tags])
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    submit()
  })
  form.append(label, input)
  if (firstSave) form.append(createTagPicker(tags, 'first-save-tag', 'Track tags, up to three'))
  form.append(error)
  frame.body.append(form)
  frame.footer.append(
    button('CANCEL', 'cancel-name', actions.close, 'button'),
    button(
      renaming || firstSave || state.overlay.purpose === 'save-as' ? 'SAVE' : 'CONTINUE',
      'save-name',
      submit,
      'button button-primary',
    ),
  )
  return frame.overlay
}

export function createTrackDeleteModal(name: string, close: () => void, confirm: () => void): HTMLElement {
  const frame = createModalFrame('Delete track?', name, undefined, 'track-delete-modal')
  frame.body.append(element('p', 'modal-subtitle',
    'This permanently removes the track and its saved race records from this device.'))
  frame.footer.append(
    button('Cancel', 'cancel-track-delete', close, 'button'),
    button('Delete track', 'confirm-track-delete', confirm, 'button button-danger'),
  )
  return frame.overlay
}
