import type { AppSnapshot } from '@/application/appState'
import { isStarterAvatarId, selectedProfileAvatarId } from '@/domain/progression/profileAvatars'

/** A local starter is a pending preference until the first unset account can adopt it.
 * Existing cloud identity (including an explicit initial or legacy card) wins. */
export function profileAvatarContext(state: Pick<AppSnapshot, 'quests' | 'preferences'> & { readonly profileAvatarAccount?: string }) {
  const progress = state.quests
  const local = state.preferences.profileAvatarId
  const owner = state.profileAvatarAccount
  const pendingOwner = state.preferences.profileAvatarPendingOwner
  if ((owner || pendingOwner) && pendingOwner !== owner) return progress?.source === 'cloud' && !progress.unavailable ? progress : {}
  if (progress?.source !== 'cloud' || progress.unavailable) return local === undefined ? {} : { profileAvatarId: local }
  if (progress.profileAvatarId === undefined && selectedProfileAvatarId(progress) === null && isStarterAvatarId(local)) {
    return { ...progress, profileAvatarId: local }
  }
  return progress
}
