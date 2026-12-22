import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { DEFAULT_SHOP_CONFIG, type ShopConfig } from '@/domain/progression/shopOffers'

type ShopTrialAccount = Pick<CloudProgressPort, 'snapshot' | 'shop'>

export type ShopTrialConfig = ShopConfig | undefined
export type ReadShopTrialConfig = () => ShopTrialConfig | Promise<ShopTrialConfig>

/** Signed-in online trials require a fresh public listing. Only offline play uses the cache. */
export function readShopTrialConfig(cloud: ShopTrialAccount | undefined,
  online = typeof navigator === 'undefined' || navigator.onLine): ShopTrialConfig | Promise<ShopTrialConfig> {
  const account = cloud?.snapshot()
  const shop = cloud?.shop
  if (!online) return shop?.lastPublishedConfig?.() ?? (account?.userId && shop ? undefined : DEFAULT_SHOP_CONFIG)
  if (!account?.userId || !shop) return DEFAULT_SHOP_CONFIG
  return shop.getConfig().catch(() => undefined)
}
