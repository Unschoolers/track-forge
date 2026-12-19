import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { button, element } from '@/ui/dom'

export interface AccountAvatarControlOptions {
  readonly kind: 'guest' | 'registered' | 'offline'
  readonly name: string
  readonly avatar?: ProfileAvatar | undefined
  readonly selectAvatar: () => void
  readonly secureAccount: () => void
}

/** Guest portraits use their initial; selecting one offers account security instead. */
export function createAccountAvatarControl(options: AccountAvatarControlOptions): HTMLElement {
  const guest = options.kind === 'guest'
  const control = button('', 'account-avatar', guest ? options.secureAccount : options.selectAvatar,
    'tf-menu-action tf-menu-action--secondary options-profile-action')
  const portrait = createRacerPortrait(options.name, guest ? undefined : options.avatar)
  const copy = element('span', 'options-profile-action-copy')
  copy.append(element('strong', undefined, 'Avatar'),
    element('span', 'options-profile-summary', guest ? 'Secure your account to choose an avatar' : 'Choose your avatar'))
  control.append(portrait, copy)
  control.setAttribute('aria-label', guest ? 'Secure your account to choose an avatar' : 'Choose your avatar')
  return control
}
