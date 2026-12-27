import type { ApiConfig } from '../infrastructure/config.js'

/** A test credential must never grant a reward against the production inventory. */
export function billingMode(config: ApiConfig): 'test' | 'live' | undefined {
  const mode = process.env.TRACKFORGE_BILLING_MODE ?? 'live'
  if (mode === 'live' && config.databaseId === 'trackforge-prod') return 'live'
  if (mode === 'test' && config.databaseId === 'trackforge-billing-test') return 'test'
  return undefined
}
