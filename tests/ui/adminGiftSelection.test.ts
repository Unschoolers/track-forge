import { describe, expect, it } from 'vitest'
import { createGiftCommand, giftOptions, type GiftOption } from '@/ui/admin/giftSelection'
import { giftAlreadyOwned, decodeGiftOwnership } from '@/ui/admin/giftOwnership'
import type { GiftCatalogPage } from '@/domain/progression/gifting'

const key = 'a'.repeat(32)
const page: GiftCatalogPage = {
  candidates: [
    { kind: 'avatar', id: 'winter', availability: 'after-release' },
    { kind: 'avatar', id: 'future', availability: 'after-release' },
    { kind: 'random-spray-can', id: 'random', availability: 'available' },
  ],
  released: [{ kind: 'avatar', id: 'winter', release: 'winter-event' }],
}

function optionAt(options: GiftOption[], index: number): GiftOption {
  const option = options[index]
  if (!option) throw new Error('Expected gift option.')
  return option
}

describe('admin gift selection', () => {
  it('offers only available rewards and matching released sources', () => {
    const options = giftOptions(page)
    expect(options.map(option => option.candidate.id)).toEqual(['winter', 'random'])
    expect(createGiftCommand(optionAt(options, 0), key, 1, ' Enjoy! ')).toEqual({
      key, rewardKind: 'avatar', rewardId: 'winter', release: 'winter-event', message: 'Enjoy!',
    })
  })

  it('validates paint quantity and omits empty messages', () => {
    const option = optionAt(giftOptions(page), 1)
    expect(createGiftCommand(option, key, 100, ' ')).toEqual({ key, rewardKind: 'random-spray-can', quantity: 100 })
    for (const quantity of [0, 101, 1.5]) expect(() => createGiftCommand(option, key, quantity, '')).toThrow()
  })

  it('checks the coin quantity separately from paint and honors exact cosmetic releases', () => {
    const shopKey = { car: 'red', item: 'chrome' } as const
    const choices = giftOptions({
      candidates: [
        { kind: 'shop-coins', id: 'coins', availability: 'available' },
        { kind: 'shop-cosmetic', id: 'red:chrome', availability: 'after-release' },
        { kind: 'shop-cosmetic', id: 'blue:chrome', availability: 'after-release' },
      ],
      released: [{ kind: 'shop-cosmetic', id: 'red:chrome', release: 12, shopKey }],
    })
    expect(choices).toHaveLength(2)
    const coins = optionAt(choices, 0)
    const cosmetic = optionAt(choices, 1)
    expect(createGiftCommand(coins, key, 1000, '')).toEqual({ key, rewardKind: 'shop-coins', quantity: 1000 })
    for (const amount of [0, 1001, 1.1]) expect(() => createGiftCommand(coins, key, amount, '')).toThrow()
    expect(createGiftCommand(cosmetic, key, 1, '')).toEqual({ key, rewardKind: 'shop-cosmetic', shopKey })
    expect(() => createGiftCommand({ candidate: cosmetic.candidate }, key, 1, '')).toThrow()
    const ownership = decodeGiftOwnership({ shop: { coins: 0, owned: [shopKey], equipped: {} } })
    expect(giftAlreadyOwned(coins, ownership)).toBe(false)
    expect(giftAlreadyOwned(cosmetic, ownership)).toBe(true)
    expect(giftAlreadyOwned(cosmetic, decodeGiftOwnership({}))).toBe(false)
  })

  it('rejects missing release evidence and invalid keys', () => {
    expect(() => createGiftCommand({ candidate: { kind: 'avatar', id: 'winter', availability: 'after-release' } }, key, 1, '')).toThrow()
    expect(() => createGiftCommand(optionAt(giftOptions(page), 1), 'bad', 1, '')).toThrow()
  })
})
