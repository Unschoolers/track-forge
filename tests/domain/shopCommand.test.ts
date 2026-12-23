import { expect, it } from 'vitest'
import { newQuestLedger, type QuestLedger } from '@/domain/progression/quests'
import { applyShopCommand, decodeShopCommand, decodeShopReceipt, sameShopCommand, type ShopCommand } from '@/domain/progression/shopCommand'
import { SHOP_EFFECTS } from '@/domain/progression/shopCatalog'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { decodeShopWallet, emptyShopWallet, type ShopWallet } from '@/domain/progression/shopWallet'

const ledger: QuestLedger = {
  ...newQuestLedger(0), balance: 12, inventory: { ...newQuestLedger(0).inventory, gold: 12 },
  paintGarage: { red: { owned: ['gold'], equipped: 'gold' } },
}
const wallet = { ...emptyShopWallet(), coins: 153 }
const base = { operationId: 'd0291145-8669-465e-9ead-e00d18240010', expectedRevision: 0 } as const
const terms = { ...base, rate: 5, offerRevision: 1, lines: [{ color: 'gold', count: 10 }] } as const
const key = { car: 'blue', item: 'metallic' } as const
const buy = { ...terms, kind: 'purchase', price: 200, key } as const
const sell = { ...terms, kind: 'sale' } as const
const equip = { ...base, kind: 'equip', car: 'blue', equipment: { finish: 'metallic' } } as const
const input = { ledger, wallet, revision: 0, config: DEFAULT_SHOP_CONFIG, now: 1000 }
function commit(command: ShopCommand, current: ShopWallet = wallet) {
  return applyShopCommand({ ...input, command, wallet: current })
}

it('separates permanent ownership from equip, debits the exact approved stock and retains surplus coins', () => {
  const result = commit(buy)
  if (!result.ok) throw new Error(result.reason)
  expect(result.wallet).toEqual({ coins: 3, owned: [key], equipped: {} })
  expect(result.ledger).toMatchObject({ balance: 2, inventory: { gold: 2 }, paintGarage: ledger.paintGarage })
  expect(result.receipt).toMatchObject({ command: buy, credited: 50, spent: 200, balance: 3, timestamp: 1000 })
  expect(ledger.inventory.gold).toBe(12)
  expect(commit(buy, result.wallet).ok).toBe(false)
  expect(commit(equip, result.wallet)).toMatchObject({ ok: true, wallet: { equipped: { blue: equip.equipment } } })
  expect(commit({ ...equip, car: 'red' }, result.wallet).ok).toBe(false)
  expect(commit({ ...equip, equipment: {} }, result.wallet).ok).toBe(true)
})

it('checks the earned color across cars and never grants an unowned effect on equip', () => {
  const neon = { ...equip, equipment: { neon: 'gold' } } as const
  const current: ShopWallet = { ...wallet, owned: [{ car: 'blue', item: 'neon' }] }
  expect(commit(neon).ok).toBe(false)
  expect(commit(neon, current).ok).toBe(true)
  expect(commit({ ...neon, equipment: { neon: 'silver' } }, current).ok).toBe(false)
})

it('does not sell any cans with a stale account, offer, price or exchange rate', () => {
  expect(commit(sell)).toMatchObject({ ok: true, wallet: { coins: 203 }, ledger: { balance: 2 } })
  for (const command of [{ ...buy, expectedRevision: 1 }, { ...buy, offerRevision: 2 }, { ...buy, price: 201 }, { ...sell, rate: 6 }]) {
    expect(commit(command).ok).toBe(false)
  }
  expect(applyShopCommand({ ...input, command: buy, config: { ...input.config, listings: [] } }).ok).toBe(false)
  expect(ledger.inventory.gold).toBe(12)
})

it('defaults only absent wallets and checks equipment against actual ownership', () => {
  expect(decodeShopWallet(undefined)).toEqual(emptyShopWallet())
  for (const malformed of [null, {}, { ...wallet, coins: -1 }, { ...wallet, coins: 1.5 },
    { ...wallet, owned: [key, key] }, { ...wallet, equipped: { blue: equip.equipment } }]) {
    expect(decodeShopWallet(malformed)).toBeNull()
  }
})

it('validates wire values and detects replay under a different operation, price, car or allocation', () => {
  for (const command of [buy, sell, equip]) {
    expect(decodeShopCommand(command)).toEqual(command)
    expect(sameShopCommand(command, { ...command })).toBe(true)
  }
  for (const bad of [null, { ...buy, operationId: 'bad' }, { ...buy, expectedRevision: -1 }, { ...buy, rate: 0 },
    { ...sell, lines: [] }, { ...sell, lines: [...sell.lines, ...sell.lines] }, { ...sell, lines: [{ color: 'gold', count: 0 }] },
    { ...buy, coins: 100 }, { ...buy, key: { ...key, item: 'bad' } }, { ...equip, equipment: { coins: 100 } }]) {
    expect(decodeShopCommand(bad)).toBeNull()
  }
  expect(sameShopCommand(buy, { ...buy, key: { ...key, car: 'green' } })).toBe(false)
  expect(sameShopCommand(sell, { ...sell, lines: [] })).toBe(false)
  expect(sameShopCommand(buy, { ...buy, price: 1 })).toBe(false)
  expect(sameShopCommand(sell, buy)).toBe(false)
})

it('refuses mismatched receipts and accepts an intact receipt after a network round trip', () => {
  for (const command of [buy, sell, { ...equip, equipment: {} }]) {
    const result = commit(command)
    if (!result.ok) throw new Error(result.reason)
    const { receipt } = result
    expect(decodeShopReceipt(JSON.parse(JSON.stringify(receipt)))).toEqual(receipt)
    for (const override of [{ operationId: 'wrong' }, { spent: 1 }, { credited: 1 }, { timestamp: -1 }, { balance: -1 }]) {
      expect(decodeShopReceipt({ ...receipt, ...override })).toBeNull()
    }
  }
})

it('binds all effect colors to the immutable operation and validates ownership on the chosen car', () => {
  const equipment = { finish: 'chrome', neon: 'gold', streaks: 'gold', smoke: 'gold', lightTrails: 'gold' } as const
  const command = { ...equip, equipment }
  const current: ShopWallet = { ...wallet, owned: [
    { car: 'blue', item: 'chrome' }, { car: 'blue', item: 'neon' },
    { car: 'blue', item: 'streaks' }, { car: 'blue', item: 'smoke' }, { car: 'blue', item: 'lightTrails' },
  ] }
  expect(decodeShopCommand(command)).toEqual(command)
  expect(commit(command, current)).toMatchObject({ ok: true, wallet: { equipped: { blue: equipment } } })
  for (const item of SHOP_EFFECTS) {
    const changed = { ...command, equipment: { ...equipment, [item]: 'silver' as const } }
    expect(sameShopCommand(command, changed)).toBe(false)
    expect(commit(changed, current)).toMatchObject({ ok: false, reason: 'color-locked' })
    expect(commit(command, { ...current, owned: current.owned.filter(key => key.item !== item) }))
      .toMatchObject({ ok: false, reason: 'not-owned' })
  }
})

it.each(SHOP_EFFECTS)('requires an earned swatch for a voluntary %s purchase', item => {
  const price = item === 'lightTrails' ? 200 : 100
  const funded = { ...wallet, coins: 250 }
  const command: ShopCommand = { ...buy, key: { car: 'blue', item }, price, lines: [] }
  expect(applyShopCommand({ ...input, wallet: funded, ledger: newQuestLedger(0), command })).toMatchObject({ ok: false })
  expect(applyShopCommand({ ...input, wallet: funded, command })).toMatchObject({ ok: true, wallet: { coins: funded.coins - price, owned: [{ car: 'blue', item }] } })
})

it('purchases Light trails for only the chosen car, restores its appearance and validates the receipt', () => {
  const trail = { car: 'blue', item: 'lightTrails' } as const
  const command = { ...buy, key: trail }
  const purchased = commit(command)
  if (!purchased.ok) throw new Error(purchased.reason)
  expect(purchased.receipt).toMatchObject({ spent: 200, command })
  expect(decodeShopReceipt(JSON.parse(JSON.stringify(purchased.receipt)))).toEqual(purchased.receipt)
  expect(purchased.wallet).toMatchObject({ coins: 3, owned: [trail], equipped: {} })
  const equipment = { lightTrails: 'gold' } as const
  const equipped = commit({ ...equip, equipment }, purchased.wallet)
  if (!equipped.ok) throw new Error(equipped.reason)
  expect(decodeShopWallet(JSON.parse(JSON.stringify(equipped.wallet)))).toEqual(equipped.wallet)
  expect(equipped.wallet.equipped).toEqual({ blue: equipment })
  expect(commit({ ...equip, car: 'red', equipment }, purchased.wallet)).toMatchObject({ ok: false, reason: 'not-owned' })
})

it('preserves hidden Light trails on a legacy equipment replacement but honors their removal by a current client', () => {
  const current: ShopWallet = { ...wallet, owned: [{ car: 'blue', item: 'lightTrails' }, { car: 'blue', item: 'neon' }],
    equipped: { blue: { lightTrails: 'gold', neon: 'gold' } } }
  const command = { ...equip, equipment: {} }
  const legacy = applyShopCommand({ ...input, wallet: current, command, preserveHiddenLightTrails: true })
  expect(legacy).toMatchObject({ ok: true, wallet: { equipped: { blue: { lightTrails: 'gold' } } }, receipt: { command } })
  expect(commit(command, current)).toMatchObject({ ok: true, wallet: { equipped: { blue: {} } } })
})
