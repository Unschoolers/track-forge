import { equippedReactions, ownsReaction, type ReactionEntitlement, type ReactionLoadoutPreference } from '@/domain/progression/reactionLoadout'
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
    const progress = account?.progress?.driverProgress
    const totalXp = progress?.totalXp ?? 0
    const legacyReactionLevel = progress?.legacyReactionLevel ?? 0
    return { totalXp, legacyReactionLevel, giftedReactionIds: progress?.giftedReactionIds ?? [], equipped: equippedReactions(controller.snapshot().preferences.reactionLoadout, account?.userId, progress),
      canEdit: Boolean(account && progress) }
  }
  return { read, save(ids) {
    const account = cloud?.snapshot()
    const progress = account?.progress?.driverProgress
    if (!account || !progress || ids.length !== 8 || new Set(ids).size !== 8 ||
        !ids.every(id => ownsReaction(id, progress))) return false
    const reactionLoadout: ReactionLoadoutPreference = { owner: account.userId, ids: [...ids] }
    controller.dispatch({ type: 'set-preferences', preferences: { ...controller.snapshot().preferences, reactionLoadout } })
    return controller.snapshot().preferences.reactionLoadout === reactionLoadout
  } }
}
