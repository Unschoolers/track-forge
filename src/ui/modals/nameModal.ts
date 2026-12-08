import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { MAX_TRACK_TAGS, TRACK_TAGS, type TrackTagId } from '@/domain/track/trackDiscovery'

function firstSaveTags(selected: Set<TrackTagId>): HTMLElement {
  const group = element('div', 'track-tag-editor')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Track tags, up to three')
  const controls = new Map<TrackTagId, HTMLButtonElement>()
  const refresh = () => controls.forEach((control, id) => {
    const active = selected.has(id)
    control.setAttribute('aria-pressed', String(active))
    control.classList.toggle('active', active)
    control.disabled = !active && selected.size >= MAX_TRACK_TAGS
  })
  group.append(element('span', 'name-label', 'TAGS · OPTIONAL'))
  for (const tag of TRACK_TAGS) {
    const control = button(tag.label, 'first-save-tag-' + tag.id, () => {
      if (selected.has(tag.id)) selected.delete(tag.id)
      else if (selected.size < MAX_TRACK_TAGS) selected.add(tag.id)
      refresh()
    }, 'track-library-filter-button track-card-tag-option')
    control.type = 'button'
    controls.set(tag.id, control)
    group.append(control)
  }
  refresh()
  return group
}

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
  if (firstSave) form.append(firstSaveTags(tags))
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
