import { expect, it } from 'vitest'
import { selectCarPaint, paintTotal, type PaintGarage } from '@/domain/progression/carPaint'
import { newQuestLedger, type QuestLedger } from '@/domain/progression/quests'
import { eligibleSales, quotePurchase, quoteSale, type CanLine } from '@/domain/progression/shopEconomy'
import { DEFAULT_SHOP_CONFIG, resolveOffer } from '@/domain/progression/shopOffers'
import { emptyShopWallet, type ShopWallet } from '@/domain/progression/shopWallet'

const key = { car: 'blue', item: 'metallic' } as const
const garage = {
  blue: { equipped: 'factory', owned: ['violet', 'silver'] },
  red: { equipped: 'gold', owned: ['gold'] },
} as const satisfies PaintGarage
function ledger(gold: number, silver = 0, paintGarage: PaintGarage = garage): QuestLedger {
  const base = newQuestLedger(0)
  const inventory = { ...base.inventory, gold, silver, violet: 80, blue: 99 }
  return { ...base, inventory, balance: paintTotal(inventory), paintGarage }
}
function wallet(coins: number): ShopWallet {
  return { ...emptyShopWallet(), coins }
}
const offer = { ...key, price: 200, rate: 5, revision: 1 }

it('prices the 28 listings independently and respects unpublishing', () => {
  const { listings } = DEFAULT_SHOP_CONFIG
  expect(listings).toHaveLength(28)
  expect(new Set(listings.map(({ car, item }) => `${car}:${item}`)).size).toBe(28)
  expect(listings.reduce((sum, { price }) => sum + price, 0)).toBe(4_800)
  expect(resolveOffer(DEFAULT_SHOP_CONFIG, key, 0)).toMatchObject(offer)
  expect(resolveOffer(DEFAULT_SHOP_CONFIG, { ...key, item: 'neon' }, 0)?.price).toBe(100)
  expect(resolveOffer(DEFAULT_SHOP_CONFIG, { ...key, item: 'lightTrails' }, 0)?.price).toBe(200)
  const hidden = DEFAULT_SHOP_CONFIG.listings.map(listing => ({ ...listing, published: false }))
  expect(resolveOffer({ ...DEFAULT_SHOP_CONFIG, listings: hidden }, key, 0)).toBeNull()
})

it('withholds locked SR stock, then sells only the surplus after the matching 15-can unlock', () => {
  const locked = ledger(30, 0, {})
  expect(eligibleSales(locked)).toEqual([])
  const unlocked = selectCarPaint({}, locked.inventory, 'red', 'gold')
  if (!unlocked) throw new Error('Gold unlock failed')
  const current = { ...locked, paintGarage: unlocked.garage, inventory: unlocked.inventory, balance: paintTotal(unlocked.inventory) }
  const lines = eligibleSales(current)
  expect(lines).toEqual([{ color: 'gold', count: 15 }])
  const result = quoteSale({ ledger: current, wallet: wallet(0), rate: 5, lines })
  expect(result).toMatchObject({ ok: true, credited: 75, balance: 75, lines })
  expect(current.inventory.gold).toBe(15)
})

it.each([[150, 10, 0], [153, 10, 3], [200, 0, 0], [226, 0, 26]])(
  'uses the minimum SR for a %i coin wallet and keeps all change', (coins, count, change) => {
    const result = quotePurchase({ offer, ledger: ledger(6, 4), wallet: wallet(coins) })
    expect(result).toMatchObject({ ok: true, credited: count * 5, balance: change,
      lines: count ? [{ color: 'gold', count: 6 }, { color: 'silver', count: 4 }] : [] })
  })

it('requires exactly the approved sale lines, including a different valid manual allocation', () => {
  const input = { offer, ledger: ledger(10, 5), wallet: wallet(150) }
  const lines = [{ color: 'silver', count: 5 }, { color: 'gold', count: 5 }] as const
  expect(quotePurchase({ ...input, lines })).toMatchObject({ ok: true, lines, balance: 0 })
  expect(quotePurchase({ ...input, lines: [] }).ok).toBe(false)
  expect(quotePurchase({ ...input, lines: [{ color: 'gold', count: 10 }, { color: 'silver', count: 1 }] }).ok).toBe(false)
  expect(quotePurchase({ ...input, ledger: ledger(4, 6), lines }).ok).toBe(false)
  expect(quotePurchase({ ...input, wallet: wallet(149), ledger: ledger(10) }).ok).toBe(false)
})

it('rejects duplicate colors, unowned SR, lower tiers, overflow, invalid amounts and unauthorized effects', () => {
  const current = ledger(40)
  const input = { rate: 5, ledger: current, wallet: wallet(1) }
  const one: CanLine = { color: 'gold', count: 1 }
  const invalid: CanLine[][] = [[], [one, one], [{ ...one, color: 'blue' }], [{ ...one, color: 'violet' }]]
  for (const lines of invalid) expect(quoteSale({ ...input, lines }).ok).toBe(false)
  for (const count of [0, -1, 1.1, 41, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    expect(quoteSale({ ...input, lines: [{ ...one, count }] }).ok).toBe(false)
  }
  expect(quoteSale({ ...input, wallet: wallet(Number.MAX_SAFE_INTEGER), lines: [one] }).ok).toBe(false)
  expect(quoteSale({ ...input, rate: Number.MAX_SAFE_INTEGER, lines: [{ ...one, count: 2 }] }).ok).toBe(false)
  expect(quotePurchase({ offer, ledger: current, wallet: { ...wallet(300), owned: [key] } }).ok).toBe(false)
  expect(quotePurchase({ offer: { ...offer, item: 'neon' }, ledger: newQuestLedger(0), wallet: wallet(300) }).ok).toBe(false)
  expect(quotePurchase({ offer, ledger: newQuestLedger(0), wallet: wallet(300) }).ok).toBe(true)
})
