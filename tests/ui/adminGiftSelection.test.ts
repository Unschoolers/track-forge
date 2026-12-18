import { describe, expect, it } from 'vitest'
import { createGiftCommand, giftOptions } from '@/ui/admin/giftSelection'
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

describe('admin gift selection', () => {
  it('offers only available rewards and matching released sources', () => {
    const options = giftOptions(page)
    expect(options.map(option => option.candidate.id)).toEqual(['winter', 'random'])
    expect(createGiftCommand(options[0], key, 1, ' Enjoy! ')).toEqual({
      key, rewardKind: 'avatar', rewardId: 'winter', release: 'winter-event', message: 'Enjoy!',
    })
  })

  it('validates paint quantity and omits empty messages', () => {
    const option = giftOptions(page)[1]
    expect(createGiftCommand(option, key, 100, ' ')).toEqual({ key, rewardKind: 'random-spray-can', quantity: 100 })
    for (const quantity of [0, 101, 1.5]) expect(() => createGiftCommand(option, key, quantity, '')).toThrow()
  })

  it('rejects missing release evidence and invalid keys', () => {
    expect(() => createGiftCommand({ candidate: page.candidates[0] }, key, 1, '')).toThrow()
    expect(() => createGiftCommand(giftOptions(page)[1], 'bad', 1, '')).toThrow()
  })
})
