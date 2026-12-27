import type { ApiConfig } from '../infrastructure/config.js'
import { OWNER_TEST_PRODUCT_ID } from './ownerTrial.js'

/** Owner sandbox permits test credit only through the owner-restricted delivery path. */
export function billingMode(config: ApiConfig): 'test' | 'live' | 'owner-test' | undefined {
  const mode = process.env.TRACKFORGE_BILLING_MODE ?? 'live'
  if (mode === 'owner-test' && config.databaseId === 'trackforge-prod') return 'owner-test'
  if (mode === 'live' && config.databaseId === 'trackforge-prod') return 'live'
  if (mode === 'test' && config.databaseId === 'trackforge-billing-test') return 'test'
  return undefined
}

/** Keep trial orders out of regular settlement and vice versa when modes change. */
export function orderMatchesMode(config: ApiConfig, productId: string | undefined): boolean {
  const mode = billingMode(config)
  return mode !== undefined && (mode === 'owner-test') === (productId === OWNER_TEST_PRODUCT_ID)
}

/** Allow unbound Play orders in regular modes. */
export function orderModeFilter(config: ApiConfig): string {
  const trial = JSON.stringify(OWNER_TEST_PRODUCT_ID)
  if (billingMode(config) === 'owner-test') return `c.productId = ${trial}`
  return `(NOT IS_DEFINED(c.productId) OR c.productId != ${trial})`
}
