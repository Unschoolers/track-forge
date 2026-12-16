import type { CloudConnectionDiagnostics, CloudSyncInfo } from '@/application/progression/cloudProgress'
import { hasPendingCupFinalization } from '@/domain/progression/rewards'

// Direct account requests can fail outside the sync coordinator.
export function hasCloudSyncFailure(info: CloudSyncInfo | undefined,
  connection: CloudConnectionDiagnostics | undefined, localError = ''): boolean {
  return Boolean(localError || info?.lastError || connection?.lastAccountFailure)
}

export function hasPendingCloudSync(info: CloudSyncInfo | undefined): boolean {
  return Boolean(info?.pendingActivities || info?.pendingRewards || info?.rewardIntegrity?.pending ||
    hasPendingCupFinalization(info?.rewardIntegrity?.cupFinalization) || info?.startupFollowupPending)
}
