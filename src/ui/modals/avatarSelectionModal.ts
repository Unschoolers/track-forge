import type { AppSnapshot } from '@/application/appState'
import { profileAvatarOptions, selectedProfileAvatarId } from '@/domain/progression/profileAvatars'
import { createAvatarPicker } from '@/ui/components/avatarPicker'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

export function createAvatarSelectionModal(state: AppSnapshot, select: (avatarId: string | null) => void, close: () => void): HTMLElement {
  const frame = createModalFrame('Choose your avatar', 'Choose a portrait for your profile.', close, 'avatar-selection-modal', 'dismiss')
  const progress = state.quests ?? state.preferences
  let draft = selectedProfileAvatarId(progress)
  frame.body.append(createAvatarPicker(profileAvatarOptions(progress), draft, id => { draft = id }))
  if (state.notice) frame.body.append(element('p', 'name-error', state.notice))
  frame.footer.append(button('Save avatar', 'save-avatar', () => select(draft), 'button button-primary'))
  return frame.overlay
}
