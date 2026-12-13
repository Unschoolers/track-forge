import { equippedReactions, ownsReaction, type ReactionLoadoutPreference } from '@/domain/progression/reactionLoadout'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'

export interface ReactionLoadoutView {
  readonly totalXp: number
  readonly legacyReactionLevel?: number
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
    return { totalXp, legacyReactionLevel, equipped: equippedReactions(controller.snapshot().preferences.reactionLoadout, account?.userId, totalXp, legacyReactionLevel),
      canEdit: Boolean(account && progress) }
  }
  return { read, save(ids) {
    const account = cloud?.snapshot()
    if (!account?.progress?.driverProgress || ids.length !== 8 || new Set(ids).size !== 8 ||
        !ids.every(id => ownsReaction(id, account.progress?.driverProgress?.totalXp ?? 0, account.progress?.driverProgress?.legacyReactionLevel))) return false
    const reactionLoadout: ReactionLoadoutPreference = { owner: account.userId, ids: [...ids] }
    controller.dispatch({ type: 'set-preferences', preferences: { ...controller.snapshot().preferences, reactionLoadout } })
    return controller.snapshot().preferences.reactionLoadout === reactionLoadout
  } }
}
