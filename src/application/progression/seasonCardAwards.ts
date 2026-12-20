import type { AppSnapshot } from '@/application/appState'
import type { QuestSnapshot } from './questService'
import { FORGE_LANES, forgeLevel, forgeReward } from '@/domain/progression/forgePass'
import { winterCardOutfit } from '@/domain/progression/winterCards'

/** Track newly committed milestones, without replaying a player's collection on sign-in. */
export class SeasonCardAwards {
  private previous: QuestSnapshot | undefined
  private owner: string | undefined
  private scope: string | undefined
  private pending: string[] = []

  observe(owner: string | undefined, quests: QuestSnapshot | undefined, scope?: string): void {
    if (owner !== this.owner || scope !== this.scope) {
      this.owner = owner
      this.scope = scope
      this.previous = undefined
      this.pending = []
    }
    if (!owner || !quests || quests.unavailable) return
    const before = this.previous
    this.previous = quests
    if (!before || before.forgePass === quests.forgePass) return
    const level = forgeLevel(quests.forgePass)
    for (let day = forgeLevel(before.forgePass) + 1; day <= level; day++) {
      for (const lane of FORGE_LANES) {
        const reward = forgeReward(day, lane)
        if (reward?.kind !== 'card') continue
        const id = winterCardOutfit(reward.car, reward.rarity)
        if (quests.ownedOutfits?.includes(id) && !before.ownedOutfits?.includes(id)) this.pending.push(id)
      }
    }
  }

  present(state: AppSnapshot): AppSnapshot {
    const owner = this.owner
    if (!owner || !this.pending.length) return state
    const outfitId = this.pending.shift()
    if (!outfitId || !state.quests?.ownedOutfits?.includes(outfitId)) return state
    return { ...state, overlay: { type: 'season-reward', owner, outfitId } }
  }
}
