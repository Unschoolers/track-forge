import type { AvatarReward } from '../../../../src/domain/progression/seasonalFeature.js'

export interface SeasonalProgress {
  readonly id: string
  readonly fingerprint: string
  readonly count: number
  readonly completed: boolean
  readonly rewardOutfitId?: string
  readonly avatarReward?: AvatarReward
}
