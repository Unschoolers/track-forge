import type { GameKind } from '@/ui/playground/catalog'
import { createTrackKindModal, trackTypes, type PickGame } from '@/ui/editor/trackKind'
import type { AppSnapshot } from '@/application/appState'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { TrackTagId } from '@/domain/track/trackDiscovery'

import { createTagPicker } from '@/ui/components/trackTags'

function nameHint(game?: GameKind) {
  return game ? 'Save privately to Arcade Studio. Publish from Studio when ready.' : 'Track names are required and must be unique.'
}

function shouldChooseTrackKind(state: AppSnapshot, actions: { readonly choose?: PickGame }): boolean {
  return state.overlay.type === 'track-name' && state.overlay.purpose === 'create' &&
    Boolean(state.playgroundAuthor && actions.choose)
}

function titleFor(state: AppSnapshot, renaming: boolean): string {
  if (renaming) return 'Rename track'
  if (state.overlay.type === 'track-name' && state.overlay.purpose === 'save-as') return 'Save track as'
  return 'Name your new track'
}

function descriptionFor(state: AppSnapshot, game?: GameKind): string {
  return state.playgroundAuthor && state.overlay.type === 'track-name' && state.overlay.purpose === 'save-as'
    ? 'Copy this layout. Changing the game resets its objectives.' : nameHint(game)
}

function nameValue(state: AppSnapshot, renaming: boolean): string {
  if (renaming) return state.currentTrack?.name ?? ''
  if (state.overlay.type !== 'track-name' || state.overlay.purpose !== 'save-as') return ''
  return `${(state.currentTrack?.name ?? 'Track').slice(0, 27)} Copy`.slice(0, 32)
}

function appendOptionalNameControls(
  state: AppSnapshot,
  form: HTMLElement,
  tags: Set<TrackTagId>,
  setGame: PickGame,
  game?: GameKind,
): void {
  if (state.playgroundAuthor && state.overlay.type === 'track-name' && state.overlay.purpose === 'save-as') {
    form.append(trackTypes(setGame, game, true))
  }
  if (state.overlay.type === 'track-name' && state.overlay.purpose === 'first-save' && !game) {
    form.append(createTagPicker(tags, 'first-save-tag', 'Track tags, up to three'))
  }
}

function createNameForm(state: AppSnapshot, actions: {
  readonly close: () => void
  readonly submit: (name: string, tags: readonly TrackTagId[], game?: GameKind) => void
}): HTMLElement {
  const game = { value: state.editor.objectives?.kind }
  const renaming = state.overlay.type === 'track-name' && state.overlay.purpose === 'rename'
  const firstSave = state.overlay.type === 'track-name' && state.overlay.purpose === 'first-save'
  const tags = new Set<TrackTagId>(firstSave ? state.currentTrack?.tags ?? [] : [])
  const frame = createModalFrame(titleFor(state, renaming), descriptionFor(state, game.value), actions.close, 'track-name-modal', 'dismiss')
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
  const submit = (): void => actions.submit(input.value, [...tags], game.value)
  form.addEventListener('submit', event => { event.preventDefault(); submit() })
  form.append(label, input)
  appendOptionalNameControls(state, form, tags, next => { game.value = next }, game.value)
  form.append(error)
  frame.body.append(form)
  frame.footer.append(
    button('CANCEL', 'cancel-name', actions.close, 'button'),
    button(renaming || firstSave || (state.overlay.type === 'track-name' && state.overlay.purpose === 'save-as') ? 'SAVE' : 'CONTINUE',
      'save-name', submit, 'button button-primary'),
  )
  return frame.overlay
}

export function createNameModal(
  state: AppSnapshot,
  actions: {
    readonly close: () => void
    readonly choose?: PickGame
    readonly submit: (name: string, tags: readonly TrackTagId[], game?: GameKind) => void
  },
): HTMLElement {
  if (state.overlay.type !== 'track-name') {
    throw new Error('Name dialog requires a track-name overlay')
  }
  if (shouldChooseTrackKind(state, actions)) {
    if (!actions.choose) throw new Error('Track kind picker requires a selection callback')
    return createTrackKindModal(actions.choose, actions.close)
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
