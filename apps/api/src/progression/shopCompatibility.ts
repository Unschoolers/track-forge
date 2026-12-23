import type { HttpRequest } from '@azure/functions'
import { CAR_IDS } from '../../../../src/domain/carId.js'
import type { ShopConfig } from '../../../../src/domain/progression/shopOffers.js'
import { SHOP_PROTOCOL_HEADER, SHOP_PROTOCOL_VERSION } from '../../../../src/domain/progression/shopProtocol.js'
import type { ShopWallet } from '../../../../src/domain/progression/shopWallet.js'

export function supportsLightTrails(request: Pick<HttpRequest, 'headers'>): boolean {
  return request.headers?.get(SHOP_PROTOCOL_HEADER) === SHOP_PROTOCOL_VERSION
}

/** Wire projection only: the persisted inventory is never downgraded. */
export function compatibleShopWallet(wallet: ShopWallet, expanded: boolean): ShopWallet {
  if (expanded) return wallet
  const equipped = { ...wallet.equipped }
  for (const car of CAR_IDS) {
    const source = equipped[car]
    if (!source?.lightTrails) continue
    const { lightTrails: _hidden, ...equipment } = source
    equipped[car] = equipment
  }
  return { ...wallet, owned: wallet.owned.filter(key => key.item !== 'lightTrails'), equipped }
}

export function compatibleShopConfig(config: ShopConfig, expanded: boolean): ShopConfig {
  return expanded ? config : { ...config, listings: config.listings.filter(listing => listing.item !== 'lightTrails') }
}
