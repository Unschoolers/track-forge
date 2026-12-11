import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort } from './cloudProgressWire'

export function hasAcceptedCommunityPolicy(cloud: Pick<CloudProgressPort, 'snapshot'> | undefined): boolean {
  return cloud?.snapshot()?.acceptedCommunityPolicyVersion === COMMUNITY_POLICY_VERSION
}

/** Called only after an affirmative user action. Older adapters keep their per-request policy checks. */
export async function rememberCommunityPolicy(cloud: Pick<CloudProgressPort, 'snapshot' | 'acceptCommunityPolicy'> | undefined): Promise<void> {
  // Authentication previews and uninitialized inventories retain the existing per-action consent.
  if (cloud?.snapshot()?.progress === null || cloud?.snapshot()?.authOnly) return
  if (!hasAcceptedCommunityPolicy(cloud)) await cloud?.acceptCommunityPolicy?.()
}
