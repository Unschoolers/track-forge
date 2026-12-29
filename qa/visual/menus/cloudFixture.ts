import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'

export function unavailable(): Promise<never> {
  return Promise.reject(new Error('This action is unavailable in the menu preview.'))
}

export function menuCloud(account: CloudAccount): CloudProgressPort {
  return {
    snapshot: () => account, needsRefresh: () => false,
    signIn: unavailable, refresh: unavailable, initialize: unavailable,
    acknowledgeRacerCard: unavailable, equipOutfit: unavailable,
    claim: unavailable, claimDriverLevel: unavailable, paint: unavailable, signOut: unavailable,
  }
}
