import { SeasonCardAwards } from './seasonCardAwards'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from './cloudProgress'
import type { QuestSnapshot } from './questService'
import { PAINT_IDS, type PaintReward } from '@/domain/progression/carPaint'
import { pendingQuestRewards, type QuestClaim, type QuestPeriod } from '@/domain/progression/quests'

interface CloudQuestDependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly isDestroyed: () => boolean
  readonly isForeground: () => boolean
  readonly economyAvailable: () => boolean
  readonly gameplayQuests: () => QuestSnapshot | undefined
  readonly hasCupPractice: () => boolean
  readonly owner: () => string | undefined
  readonly presentationScope?: () => string | undefined
  readonly runCloudMutation: (operation: (cloud: CloudProgressPort) => Promise<void>) => void
}

/** Owns the claim receipt contract and account-scoped reward presentation. */
export class CloudQuestFlow {
  private readonly seasonCards = new SeasonCardAwards()
  private readonly presentedRacerCards = new Set<string>()
  private presentationScope: string | undefined

  constructor(private readonly dependencies: CloudQuestDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  claimCloudQuests(claims: readonly QuestClaim[], period?: QuestPeriod): void {
    this.dependencies.runCloudMutation(cloud => this.processCloudQuestClaims(cloud, claims, period))
  }

  private async processCloudQuestClaims(cloud: CloudProgressPort, claims: readonly QuestClaim[], period?: QuestPeriod): Promise<void> {
    const userId = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    const rewards = new Map<PaintReward['color'], number>()
    const sameAccount = () => Boolean(userId) && cloud.snapshot()?.userId === userId && cloud.accountEpoch?.() === epoch
    try {
      for (const claim of claims) {
        if (!this.canContinueQuestClaims(sameAccount)) break
        const shouldContinue = await this.claimOneQuestReward(cloud, claim, userId, sameAccount, rewards)
        if (!shouldContinue) break
      }
    } finally {
      this.publishQuestClaimReceipt(sameAccount, rewards, period, claims)
    }
  }

  private canContinueQuestClaims(sameAccount: () => boolean): boolean {
    return !this.dependencies.isDestroyed() && this.dependencies.economyAvailable() && this.state.overlay.type === 'quests' && sameAccount()
  }

  private async claimOneQuestReward(
    cloud: CloudProgressPort,
    claim: QuestClaim,
    userId: string | undefined,
    sameAccount: () => boolean,
    rewards: Map<PaintReward['color'], number>,
  ): Promise<boolean> {
    const before = cloud.snapshot()?.progress
    if (!before || before.ledger[claim.period].id !== claim.periodId || before.ledger[claim.period].claimed.includes(claim.reward)) return false
    const result = await cloud.claim(claim)
    if (!sameAccount() || result.userId !== userId) return false
    const transaction = result.transaction
    if (!transaction) {
      if (result.progress?.ledger[claim.period].id === claim.periodId && result.progress.ledger[claim.period].claimed.includes(claim.reward)) {
        throw new Error('Claim committed without a ledger receipt. Check your paint history.')
      }
      return false
    }
    if (transaction.type !== 'quest-reward' || transaction.sourceId !== `quest:${claim.period}:${claim.periodId}:${claim.reward}`) {
      throw new Error('Claim returned an unexpected ledger receipt.')
    }
    for (const color of PAINT_IDS) {
      const count = transaction.delta[color] ?? 0
      if (count > 0) rewards.set(color, (rewards.get(color) ?? 0) + count)
    }
    return true
  }

  private publishQuestClaimReceipt(
    sameAccount: () => boolean,
    rewards: Map<PaintReward['color'], number>,
    period: QuestPeriod | undefined,
    claims: readonly QuestClaim[],
  ): void {
    if (this.dependencies.isDestroyed() || this.state.overlay.type !== 'quests' || !sameAccount()) return
    const receipt = PAINT_IDS.flatMap(color => {
      const count = rewards.get(color)
      return count ? [{ color, count }] : []
    })
    const first = claims[0]?.period
    const source = first && claims.every(claim => claim.period === first) ? first : 'mixed'
    if (period || receipt.length) this.dependencies.update({ ...this.state,
      ...(period ? { overlay: { type: 'quests' as const, period } } : {}),
      ...(receipt.length ? { questRedemption: receipt, questRedemptionSource: source } : {}) })
  }

  private scopePresentation(state: AppSnapshot): { state: AppSnapshot; changed: boolean } {
    const scope = this.dependencies.presentationScope?.()
    if (scope === this.presentationScope) return { state, changed: false }
    this.presentationScope = scope
    const { questCompletion: _completion, questRedemption: _redemption, questRedemptionSource: _source, ...rest } = state
    const overlay = state.overlay.type === 'season-reward' || state.overlay.type === 'racer-reward'
      ? { type: 'none' as const } : state.overlay
    return { state: { ...rest, overlay, careerRedemption: undefined }, changed: true }
  }

  attachQuestPresentation(state: AppSnapshot): AppSnapshot {
    const scoped = this.scopePresentation(state)
    state = scoped.state
    const quests = this.dependencies.gameplayQuests()
    const previousPending = this.state.quests ? pendingQuestRewards(this.state.quests.ledger) : 0
    const newlyReady = quests ? pendingQuestRewards(quests.ledger) - previousPending : 0
    const completed = Boolean(!scoped.changed && this.state.quests && quests && !quests.error && newlyReady > 0)
    const menu = state.weeklyCupMenu
    let normalized: AppSnapshot = {
      ...state,
      quests: quests && menu?.status === 'ready' ? { ...quests, weeklyCup: menu.configuration } : quests,
      cupPracticeAllowed: this.dependencies.hasCupPractice(),
      ...(!quests && state.overlay.type === 'quests' ? { overlay: { type: 'none' as const } } : {}),
      ...(completed ? { questCompletion: { count: newlyReady } } : {}),
    }
    const owner = this.dependencies.owner()
    this.seasonCards.observe(owner, quests, this.presentationScope)
    normalized = this.reconcileRacerRewardOverlay(normalized, owner)
    return this.presentPendingRacerReward(normalized, owner, quests)
  }

  private reconcileRacerRewardOverlay(state: AppSnapshot, owner: string | undefined): AppSnapshot {
    if (state.overlay.type !== 'racer-reward' && state.overlay.type !== 'season-reward') return state
    if (owner === state.overlay.owner && (state.overlay.type !== 'season-reward' || state.quests?.ownedOutfits?.includes(state.overlay.outfitId))) return state
    return { ...state, overlay: { type: 'none' } }
  }

  private presentPendingRacerReward(state: AppSnapshot, owner: string | undefined, quests: QuestSnapshot | undefined): AppSnapshot {
    if (state.mode !== 'home' || state.overlay.type !== 'none' || !this.dependencies.isForeground() || !owner ||
      !quests || quests.readOnly || quests.error) return state
    const pending = quests.racerCards?.filter(card => !card.revealed &&
      !this.presentedRacerCards.has(JSON.stringify([owner, this.presentationScope, card.week]))).sort((a, b) => a.week - b.week)[0]
    if (!pending) return this.seasonCards.present(state)
    this.presentedRacerCards.add(JSON.stringify([owner, this.presentationScope, pending.week]))
    return { ...state, overlay: { type: 'racer-reward', owner, week: pending.week } }
  }

}
