import type { AppSnapshot } from '@/application/appState'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { createCareerShortcut } from '@/ui/components/careerShortcut'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { button, createUiSurface, element } from '@/ui/dom'

type Identity = Pick<AppSnapshot, 'preferences' | 'quests' | 'profileAvatarAccount' | 'career'>

interface HomeIdentityActions {
  readonly guest?: boolean
  readonly profile?: () => void
  readonly career?: () => void
}

function profileControl(
  name: string,
  state: Identity,
  actions: HomeIdentityActions,
): HTMLButtonElement {
  const control = button(
    '',
    'profile',
    () => actions.profile?.(),
    'home-identity-profile',
  )
  control.dataset.uiSurface = 'artwork'
  control.disabled = !actions.profile
  control.setAttribute('aria-label', `Profile · ${name}`)
  const avatar = actions.guest
    ? undefined
    : selectProfileAvatar(profileAvatarContext(state))
  const portrait = createRacerPortrait(name, avatar)
  const title = element('span', 'home-identity-name')
  const chevron = element('span', 'home-identity-chevron', '›')
  chevron.setAttribute('aria-hidden', 'true')
  title.append(element('strong', undefined, name), chevron)
  control.append(portrait, title)
  return control
}

/** Compact home identity and independent career navigation. */
export function createHomeIdentity(
  state: Identity,
  actions: HomeIdentityActions,
): HTMLElement {
  const identity = createUiSurface('div', 'home-identity', 'dense')
  const name = actions.guest
    ? 'Guest'
    : state.preferences.displayName?.trim() || 'Driver'
  identity.append(profileControl(name, state, actions))
  if (state.career && actions.career)
    identity.append(createCareerShortcut(state.career.progress, actions.career))
  return identity
}
