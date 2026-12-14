/** Only fixed phase names may cross the diagnostics boundary. */
export const REWARD_FAILURE_STAGES = ['podium', 'standings', 'inventory', 'settlement', 'entitlements'] as const
export type RewardFailureStage = typeof REWARD_FAILURE_STAGES[number]
export const REWARD_FAILURE_HEADER = 'X-TrackForge-Reward-Stage'
