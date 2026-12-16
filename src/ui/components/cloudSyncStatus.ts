import type { CloudConnectionDiagnostics, CloudSyncInfo } from '@/application/progression/cloudProgress'

// Direct account requests can fail outside the sync coordinator.
export function hasCloudSyncFailure(info: CloudSyncInfo | undefined,
  connection: CloudConnectionDiagnostics | undefined, localError = ''): boolean {
  return Boolean(localError || info?.lastError || connection?.lastAccountFailure)
}

export function hasPendingCloudSync(info: CloudSyncInfo | undefined): boolean {
  return Boolean(info?.pendingActivities || info?.pendingRewards || info?.rewardIntegrity?.pending || info?.rewardIntegrity?.cupFinalization?.weeks.length ||
    info?.rewardIntegrity?.cupFinalization?.more || info?.startupFollowupPending)
}
