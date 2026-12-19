import { DEFAULT_REACTION_LOADOUT, equippedReactions, ownsReaction, reactionEntitlement, type ReactionEntitlement, type ReactionLoadoutPreference } from '@/domain/progression/reactionLoadout'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'

export interface ReactionLoadoutView extends ReactionEntitlement {
  readonly equipped: readonly RaceReaction[]
  readonly canEdit: boolean
}
export interface ReactionGarageActions {
  read(): ReactionLoadoutView
  save(ids: readonly RaceReaction[]): boolean
}
export function reactionGarageActions(controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>, cloud: CloudProgressPort | undefined): ReactionGarageActions {
  const read = () => {
    const account = cloud?.snapshot()
    const progress = reactionEntitlement(account?.progress)
    return { ...progress, equipped: equippedReactions(controller.snapshot().preferences.reactionLoadout, account?.userId, progress),
      canEdit: Boolean(account?.progress?.driverProgress || progress.forgePass) }
  }
  return { read, save(ids) {
    const account = cloud?.snapshot()
    const progress = reactionEntitlement(account?.progress)
    if (!account || !(account.progress?.driverProgress || progress.forgePass) || ids.length !== DEFAULT_REACTION_LOADOUT.length || new Set(ids).size !== ids.length ||
        !ids.every(id => ownsReaction(id, progress))) return false
    const reactionLoadout: ReactionLoadoutPreference = { owner: account.userId, ids: [...ids] }
    controller.dispatch({ type: 'set-preferences', preferences: { ...controller.snapshot().preferences, reactionLoadout } })
    return controller.snapshot().preferences.reactionLoadout === reactionLoadout
  } }
}
