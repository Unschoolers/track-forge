import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compareAccountOwners, sameComparison } from '../../src/auth/accountChoice.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

const storage = vi.hoisted(() => ({ read: vi.fn(), publicProgress: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: storage.read }))
vi.mock('../../src/progression/progress.js', () => ({ publicProgress: storage.publicProgress }))

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const guestId = `guest_${'a'.repeat(32)}`
const existingId = '123'

beforeEach(() => { vi.resetAllMocks() })

describe('account choice comparison', () => {
  it('reports exact XP, cans, and legendary ownership for each stable owner', async () => {
    const guest = { id: 'progress', userId: guestId }
    storage.read.mockResolvedValueOnce(guest).mockResolvedValueOnce(undefined)
    storage.publicProgress.mockReturnValue({
      driverProgress: { totalXp: 1475 },
      ledger: { balance: 16 },
      revision: 7,
      studioSkins: { 'studio-skin': 'owned' },
      vintageSkin: 'owned',
      monsterTruckSkin: 'owned',
      ownedOutfits: ['yellow:s1-legendary', 'blue:racer-ember-l', 'blue:racer-ember-r'],
      avatarRewards: [
        { outfitId: 'blue:racer-ember-l', rarity: 'Legendary' },
        { outfitId: 'blue:racer-night-l', rarity: 'Legendary' },
        { outfitId: 'blue:racer-ember-r', rarity: 'Rare' },
      ],
      racerCards: [{ rank: 3, entrants: 100 }, { rank: 4, entrants: 100 }],
    })

    await expect(compareAccountOwners(config, guestId, existingId)).resolves.toEqual({
      guest: { userId: guestId, xp: 1475, cans: 16, legendary: 7, revision: 7 },
      existing: { userId: existingId, xp: 0, cans: 0, legendary: 0, revision: 0 },
    })
    expect(storage.read).toHaveBeenCalledWith(config, guestId)
    expect(storage.read).toHaveBeenCalledWith(config, existingId)
    expect(storage.publicProgress).toHaveBeenCalledExactlyOnceWith(guest)
  })

  it('treats a changed owner or revision as a stale comparison even when the counts match', () => {
    const summary = {
      guest: { userId: guestId, xp: 1, cans: 1, legendary: 0, revision: 1 },
      existing: { userId: existingId, xp: 2, cans: 1, legendary: 0, revision: 1 },
    }

    expect(sameComparison(summary, structuredClone(summary))).toBe(true)
    expect(sameComparison(summary, { ...summary, existing: { ...summary.existing, userId: '456' } })).toBe(false)
    expect(sameComparison(summary, { ...summary, guest: { ...summary.guest, revision: 2 } })).toBe(false)
  })
})
