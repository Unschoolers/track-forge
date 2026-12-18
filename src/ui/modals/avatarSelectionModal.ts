import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import type { AppSnapshot } from '@/application/appState'
import { profileAvatarOptions, selectedProfileAvatarId } from '@/domain/progression/profileAvatars'
import { createAvatarPicker } from '@/ui/components/avatarPicker'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

type PickerState = { draft: string | null; equipped: string | null; body: HTMLElement; notice: HTMLElement; save: HTMLButtonElement }
const pickerStates = new WeakMap<HTMLElement, PickerState>()

export function refreshAvatarSelectionModal(modal: HTMLElement, state: AppSnapshot): boolean {
  const picker = pickerStates.get(modal)
  if (!picker) return false
  const busy = state.quests?.error === 'Synchronizing cloud inventory…'
  const options = profileAvatarOptions(profileAvatarContext(state))
  picker.body.replaceChildren(createAvatarPicker(options, picker.draft, id => { picker.draft = id }, busy, { equipped: picker.equipped, displayName: state.preferences.displayName ?? '' }))
  picker.notice.textContent = state.notice ?? (busy ? 'Saving avatar…' : state.quests?.error ?? '')
  picker.save.disabled = busy
  picker.save.textContent = busy ? 'Saving avatar…' : 'Save avatar'
  return true
}

export function createAvatarSelectionModal(state: AppSnapshot, select: (avatarId: string | null) => void, close: () => void): HTMLElement {
  const frame = createModalFrame('Choose your avatar', 'Select a portrait, then save your choice.', close, 'avatar-selection-modal', 'dismiss')
  const body = element('div', 'avatar-picker-container')
  const notice = element('p', 'name-error')
  notice.setAttribute('role', 'status')
  const equipped = selectedProfileAvatarId(profileAvatarContext(state))
  const picker: PickerState = { draft: equipped, equipped, body, notice, save: button('Save avatar', 'save-avatar', () => select(picker.draft), 'button button-primary') }
  pickerStates.set(frame.overlay, picker)
  frame.body.append(body, notice)
  frame.footer.append(picker.save)
  refreshAvatarSelectionModal(frame.overlay, state)
  return frame.overlay
}
