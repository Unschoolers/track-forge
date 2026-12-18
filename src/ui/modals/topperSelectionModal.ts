import type { AppSnapshot } from '@/application/appState'
import { DEFAULT_PLAYER_IDENTITY, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { CAR_SPECS } from '@/domain/config'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createTopperChoices, createTopperMarker } from '@/ui/components/playerTopperPicker'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

const notices = new WeakMap<HTMLElement, HTMLElement>()

/** Update feedback without discarding the current draft. */
export function refreshTopperSelectionModal(modal: HTMLElement, state: AppSnapshot): boolean {
  const notice = notices.get(modal)
  if (!notice) return false
  notice.textContent = state.notice ?? ''
  return true
}

export function createTopperSelectionModal(
  state: AppSnapshot,
  save: (identity: PlayerIdentity) => void,
  close: () => void,
): HTMLElement {
  const frame = createModalFrame('Choose your topper', 'Preview your racing emblem.', close, 'topper-selection-modal')
  let draft = state.preferences.playerIdentity ?? DEFAULT_PLAYER_IDENTITY
  const preview = createUiSurface('div', 'topper-preview', 'artwork')
  const emblem = element('div', 'topper-preview-emblem')
  const car = element('img', 'topper-preview-car')
  car.src = vehicleBitmapUrl(state.preferences.car)
  car.alt = ''
  car.draggable = false
  const caption = element('p', 'modal-subtitle', CAR_SPECS[state.preferences.car].name)
  const renderPreview = () => {
    emblem.replaceChildren(createTopperMarker(draft))
    preview.setAttribute('aria-label', `${draft.color} ${draft.icon} topper on ${CAR_SPECS[state.preferences.car].name}`)
  }
  preview.setAttribute('role', 'img')
  preview.append(emblem, car, caption)
  renderPreview()
  const choices = createTopperChoices(draft, identity => {
    draft = identity
    renderPreview()
  })
  const notice = element('p', 'name-error')
  notice.setAttribute('role', 'status')
  notices.set(frame.overlay, notice)
  refreshTopperSelectionModal(frame.overlay, state)
  frame.body.append(preview, choices, notice)
  frame.footer.append(button('Save topper', 'save-topper', () => save(draft), 'button button-primary'))
  return frame.overlay
}
