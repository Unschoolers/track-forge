import type { CloudProgressPort } from './cloudProgressWire'
import type { CloudAccountAccess } from './cloudAccountAccess'
import { BillingClient, type PaymentPlatform } from './billingClient'

export type { BillingClient, PaymentPlatform }

export function createBillingClient(cloud: Pick<CloudProgressPort, 'snapshot' | 'refresh' | 'rehearsalKey'>,
  access: CloudAccountAccess, platform?: PaymentPlatform): BillingClient | undefined {
  if (!platform) return undefined
  function owner() {
    const account = cloud.snapshot()
    return account?.accountKind === 'registered' && account.billingAvailable && account.progress ? account.userId : undefined
  }
  return new BillingClient({ ...access, owner, rehearsal: () => cloud.rehearsalKey?.() },
    () => cloud.refresh(undefined, false), platform)
}
