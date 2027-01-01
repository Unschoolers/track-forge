import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { AppSnapshot } from '@/application/appState'
import { DEFAULT_PLAYER_IDENTITY, TOPPER_COLORS, TOPPER_ICONS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { ANTENNA } from '@/presentation/topperAtlas'
import { vehicleBitmapBounds, vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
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
  const frame = createModalFrame('Topper', 'Choose your antenna topper.', close, 'topper-selection-modal')
  let draft = state.preferences.playerIdentity ?? DEFAULT_PLAYER_IDENTITY
  const preview = createUiSurface('div', 'topper-preview', 'artwork')
  const selected = element('div', 'topper-preview-selected')
  const emblem = element('div', 'topper-preview-emblem')
  const name = element('strong', 'topper-preview-name')
  const color = element('span', 'topper-preview-color')
  selected.append(emblem, name, color)
  const track = element('div', 'topper-preview-track')
  const raceMarker = element('div', 'topper-preview-race-marker')
  const bounds = vehicleBitmapBounds(state.preferences.car)
  const length = bounds.width
  track.style.setProperty('--mount-top', `${100 * (bounds.x + length - ANTENNA.mountX) / length}%`)
  track.style.setProperty('--tip-left', `${50 + 100 * ANTENNA.tipY / length}%`)
  track.style.setProperty('--mast', `${100 * (ANTENNA.mountY - ANTENNA.tipY) / length}%`)
  track.style.setProperty('--ornament', `${100 * ANTENNA.size / length}%`)
  const car = element('img', 'topper-preview-car')
  car.src = vehicleBitmapUrl(state.preferences.car)
  car.alt = ''
  car.draggable = false
  track.append(raceMarker, car)
  const renderPreview = () => {
    emblem.replaceChildren(createTopperMarker(draft))
    raceMarker.replaceChildren(createTopperMarker(draft))
    name.textContent = TOPPER_ICONS[draft.icon]
    color.textContent = draft.color
    preview.style.setProperty('--topper-accent', `#${TOPPER_COLORS[draft.color].toString(16).padStart(6, '0')}`)
    preview.setAttribute('aria-label', `${draft.color} ${draft.icon} topper on the ${vehicleBodyLabel(state.preferences.car).toLowerCase()}`)
  }
  preview.setAttribute('role', 'img')
  preview.append(selected, track)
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
