import { describe, expect, it } from 'vitest'
import { DEFAULT_SHOP_CONFIG, publicShopConfig } from '../../../../src/domain/progression/shopOffers.js'
import type { ShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { compatibleShopConfig, compatibleShopWallet, supportsLightTrails } from '../../src/progression/shopCompatibility.js'

describe('expanded shop compatibility', () => {
  it('opts in to the new wire shape explicitly', () => {
    expect(supportsLightTrails({ headers: new Headers() })).toBe(false)
    expect(supportsLightTrails({ headers: new Headers({ 'X-TrackForge-Shop': '2' }) })).toBe(true)
  })

  it('hides the four new listings from old clients without changing published terms', () => {
    const config = publicShopConfig(DEFAULT_SHOP_CONFIG, Date.now())
    const legacy = compatibleShopConfig(config, false)
    expect(legacy).toEqual({ ...config, listings: config.listings.filter(item => item.item !== 'lightTrails') })
    expect(compatibleShopConfig(config, true)).toBe(config)
    expect(config.listings.filter(item => item.item === 'lightTrails')).toHaveLength(4)
  })

  it('preserves coins, other equipment, ownership and the original wallet', () => {
    const wallet: ShopWallet = {
      coins: 43,
      owned: [{ car: 'blue', item: 'lightTrails' }, { car: 'blue', item: 'metallic' }, { car: 'red', item: 'lightTrails' }],
      equipped: { blue: { finish: 'metallic', lightTrails: 'cyan' }, red: { lightTrails: 'gold' } },
    }
    expect(compatibleShopWallet(wallet, false)).toEqual({
      coins: 43, owned: [{ car: 'blue', item: 'metallic' }], equipped: { blue: { finish: 'metallic' }, red: {} },
    })
    expect(compatibleShopWallet(wallet, true)).toBe(wallet)
    expect(wallet.equipped.red?.lightTrails).toBe('gold')
  })
})
