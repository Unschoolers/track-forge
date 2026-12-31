import type { RouteKind } from '@/domain/model'
import type { GameKind } from '@/ui/playground/catalog'
import { createTrackKindModal, trackPicker, type PickTrack } from '@/ui/editor/trackKind'
import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { TrackTagId } from '@/domain/track/trackDiscovery'

import { createTagPicker } from '@/ui/components/trackTags'

function nameHint(game?: GameKind) {
  return game ? 'Save privately to Arcade Studio. Publish from Studio when ready.' : 'Track names are required and must be unique.'
}

function titleFor(state: AppSnapshot, renaming: boolean): string {
  if (renaming) return 'Rename track'
  if (state.overlay.type === 'track-name' && state.overlay.purpose === 'save-as') return 'Save track as'
  return 'Name your new track'
}

function descriptionFor(state: AppSnapshot, game?: GameKind): string {
  if (state.currentTrack?.drift || !state.playgroundAuthor || state.overlay.type !== 'track-name' || state.overlay.purpose !== 'save-as') return nameHint(game)
  return game ? 'Changing games resets objectives on the point-to-point copy.' : 'Choose Point to point for mini-games.'
}

function nameValue(state: AppSnapshot, renaming: boolean): string {
  if (renaming) return state.currentTrack?.name ?? ''
  if (state.overlay.type !== 'track-name' || state.overlay.purpose !== 'save-as') return ''
  return `${(state.currentTrack?.name ?? 'Track').slice(0, 27)} Copy`.slice(0, 32)
}

function copyOptions(state: AppSnapshot) {
  if (state.currentTrack?.drift || !state.playgroundAuthor || state.overlay.type !== 'track-name' || state.overlay.purpose !== 'save-as') return
  return trackPicker(true, state.editor.routeKind, state.editor.objectives?.kind)
}

type SubmitName = (name: string, tags: readonly TrackTagId[], game?: GameKind, routeKind?: RouteKind) => void

function createNameForm(state: AppSnapshot, actions: {
  readonly close: () => void
  readonly submit: SubmitName
}): HTMLElement {
  const game = state.editor.objectives?.kind
  const options = copyOptions(state)
  const renaming = state.overlay.type === 'track-name' && state.overlay.purpose === 'rename'
  const firstSave = state.overlay.type === 'track-name' && state.overlay.purpose === 'first-save'
  const tags = new Set<TrackTagId>(firstSave ? state.currentTrack?.tags ?? [] : [])
  const frame = createModalFrame(titleFor(state, renaming), descriptionFor(state, game), actions.close, 'track-name-modal', 'dismiss')
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'TRACK NAME')
  label.htmlFor = 'track-name-input'
  const input = element('input', 'name-input')
  input.id = 'track-name-input'
  input.name = 'track-name'
  input.maxLength = 32
  input.autocomplete = 'off'
  input.placeholder = 'Example: Midnight Harbor'
  input.value = nameValue(state, renaming)
  const error = element('div', 'name-error', state.notice ?? '')
  error.setAttribute('role', 'alert')
  const submit = (): void => {
    const copy = options?.read()
    if (copy && !copy.game && copy.routeKind !== state.editor.routeKind) {
      actions.submit(input.value, [...tags], undefined, copy.routeKind)
      return
    }
    actions.submit(input.value, [...tags], copy ? copy.game : game)
  }
  form.addEventListener('submit', event => { event.preventDefault(); submit() })
  form.append(label, input)
  if (options) form.append(options.picker)
  if (firstSave && !game) form.append(createTagPicker(tags, 'first-save-tag', 'Track tags, up to three'))
  form.append(error)
  frame.body.append(form)
  frame.footer.append(
    button('CANCEL', 'cancel-name', actions.close, 'button'),
    button('SAVE', 'save-name', submit, 'button button-primary'),
  )
  return frame.overlay
}

export function createNameModal(
  state: AppSnapshot,
  actions: {
    readonly close: () => void
    readonly choose?: PickTrack
    readonly drawDrift?: (route: RouteKind) => void
    readonly submit: SubmitName
  },
): HTMLElement {
  if (state.overlay.type !== 'track-name') {
    throw new Error('Name dialog requires a track-name overlay')
  }
  if (state.overlay.purpose === 'create') {
    if (!actions.choose) throw new Error('Track kind picker requires a selection callback')
    return createTrackKindModal(actions.choose, actions.close, state.playgroundAuthor === true,
      state.driftAvailable ? actions.drawDrift : undefined)
  }
  return createNameForm(state, actions)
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
