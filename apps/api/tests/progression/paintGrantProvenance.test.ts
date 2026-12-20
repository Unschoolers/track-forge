import { describe, expect, it } from 'vitest'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { FORGE_PASS, forgeSpinSourceId } from '../../../../src/domain/progression/forgePass.js'
import { createRewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { paintRewardGrant } from '../../src/progression/paintGrantProvenance.js'

function receipt(overrides: Partial<PaintTransaction> = {}): PaintTransaction {
  return {
    id: 'paint:quest:daily:12:race', kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1,
    sequence: 2, timestamp: 200, sourceId: 'quest:daily:12:race', type: 'quest-reward',
    delta: { green: 2, rose: 1 }, ...overrides,
  }
}

describe('paintRewardGrant', () => {
  it('projects each paint color and uses the committed delivery timestamp for recovered quests', () => {
    const tx = receipt({ earnedAt: 100 })
    expect(paintRewardGrant('player', tx)).toEqual(createRewardGrant({
      userId: 'player', sourceType: 'quest', sourceId: tx.sourceId, grantedAt: 200, isTest: false,
      items: [{ rewardId: 'green', kind: 'paint', quantity: 2 }, { rewardId: 'rose', kind: 'paint', quantity: 1 }],
    }))
  })

  it.each([
    ['inbox-gift', 'admin-gift:0123456789abcdef0123456789abcdef', 'gift'],
    ['driver-level-reward', 'driver:level:2', 'driver'],
    ['live-event-reward', 'event:challenge:one', 'live-event'],
  ] as const)('maps %s to its authoritative source', (type, sourceId, sourceType) => {
    const tx = receipt({ type, sourceId, delta: { gold: 3 } })
    expect(paintRewardGrant('player', tx)).toEqual(createRewardGrant({
      userId: 'player', sourceType, sourceId, grantedAt: tx.timestamp, isTest: false,
      items: [{ rewardId: 'gold', kind: 'paint', quantity: 3 }],
    }))
  })

  it('recognizes the registered Forge spin and attaches its season', () => {
    const sourceId = forgeSpinSourceId({ seasonId: FORGE_PASS.id, day: 2, lane: 'free' })
    const tx = receipt({ type: 'live-event-reward', sourceId, delta: { gold: 1 } })
    expect(paintRewardGrant('player', tx)).toEqual(createRewardGrant({
      userId: 'player', sourceType: 'season-pass', sourceId, seasonId: FORGE_PASS.id,
      grantedAt: tx.timestamp, isTest: false, items: [{ rewardId: 'gold', kind: 'paint', quantity: 1 }],
    }))
  })

  it.each([
    'event:forge-other:winter-legends-2026:2:free',
    'event:forge:unknown-season:2:free',
    'event:forge:winter-legends-2026:02:free',
    'event:forge:winter-legends-2026:2:free:extra',
  ])('does not attribute an unrecognized event to the Season Pass: %s', sourceId => {
    const tx = receipt({ type: 'live-event-reward', sourceId, delta: { gold: 1 } })
    expect(paintRewardGrant('player', tx)).toEqual(createRewardGrant({
      userId: 'player', sourceType: 'live-event', sourceId, grantedAt: tx.timestamp, isTest: false,
      items: [{ rewardId: 'gold', kind: 'paint', quantity: 1 }],
    }))
  })

  it.each(['opening-balance', 'paint-purchase', 'paint-conversion'] as const)('excludes %s', type => {
    expect(paintRewardGrant('player', receipt({ type }))).toBeUndefined()
  })

  const invalidDeltas: readonly PaintTransaction['delta'][] = [{ green: -1 }, { green: 1, rose: -1 }, {}, { green: 0 }, { green: 1.5 }]
  it.each(invalidDeltas)(
    'rejects empty or invalid reward deltas', delta => {
      expect(paintRewardGrant('player', receipt({ delta }))).toBeUndefined()
    },
  )
})
