import { describe, expect, it } from 'vitest'
import { createRewardGrant, decodeRewardGrant, type RewardGrantInput, type RewardGrantSource,
  type RewardGrantItemKind } from '../../src/domain/progression/rewardGrant.js'

const input: RewardGrantInput = {
  userId: 'player:one', sourceType: 'quest', sourceId: 'daily/2026-12-01',
  seasonId: 'winter', grantedAt: 1234, isTest: false,
  items: [{ rewardId: 'blue', kind: 'paint', quantity: 3 }],
}

describe('reward provenance', () => {
  it('constructs and decodes a permanent versioned receipt', () => {
    const grant = createRewardGrant(input)
    expect(grant).toMatchObject({ ...input, kind: 'reward-provenance', schemaVersion: 1, ttl: -1 })
    expect(decodeRewardGrant(JSON.parse(JSON.stringify(grant)))).toEqual(grant)
    expect(decodeRewardGrant({ ...grant, _rid: 'rid', _self: 'self', _etag: 'etag', _attachments: 'attachments/', _ts: 12 })).toEqual(grant)
    expect(grant.items).not.toBe(input.items)
    expect(grant.items[0]).not.toBe(input.items[0])
  })

  it('supports every declared source and item kind', () => {
    const sources: RewardGrantSource[] = ['season-pass', 'cup', 'quest', 'gift', 'driver', 'live-event']
    const kinds: RewardGrantItemKind[] = ['paint', 'card', 'reaction', 'skin', 'outfit', 'avatar', 'spin-right', 'xp']
    for (const sourceType of sources) {
      const grant = createRewardGrant({ ...input, sourceType,
        items: kinds.map(kind => ({ kind, rewardId: kind, quantity: 1 })) })
      expect(decodeRewardGrant(grant)).toEqual(grant)
    }
  })

  it('scopes stable IDs by player, source, and test run', () => {
    const grant = createRewardGrant(input)
    expect(createRewardGrant({ ...input, grantedAt: 9999 }).id).toBe(grant.id)
    const variants: RewardGrantInput[] = [
      { ...input, userId: 'player:two' }, { ...input, sourceType: 'gift' },
      { ...input, sourceId: 'daily/2026-12-02' },
      { ...input, isTest: true, testRunId: 'run:one' },
      { ...input, isTest: true, testRunId: 'run:two' },
    ]
    const ids = [grant.id, ...variants.map(value => createRewardGrant(value).id)]
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every(id => !['/', '\\', '?', '#'].some(char => id.includes(char)))).toBe(true)
    expect(createRewardGrant({ ...input, userId: 'a:b', sourceId: 'c' }).id)
      .not.toBe(createRewardGrant({ ...input, userId: 'a', sourceId: 'b:c' }).id)
  })

  it('requires a test run only for test grants', () => {
    expect(() => createRewardGrant({ ...input, isTest: true })).toThrow(TypeError)
    expect(() => createRewardGrant({ ...input, testRunId: 'run' })).toThrow(TypeError)
    expect(() => createRewardGrant({ ...input, isTest: true, testRunId: '' })).toThrow(TypeError)
    const grant = createRewardGrant({ ...input, isTest: true, testRunId: 'run' })
    expect(decodeRewardGrant({ ...grant, isTest: false })).toBeUndefined()
    expect(decodeRewardGrant({ ...grant, testRunId: 'other' })).toBeUndefined()
  })

  it('rejects invalid quantities and repeated item identities', () => {
    for (const quantity of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      const invalid = { ...input, items: [{ rewardId: 'blue', kind: 'paint' as const, quantity }] }
      expect(() => createRewardGrant(invalid)).toThrow(TypeError)
      expect(decodeRewardGrant({ ...createRewardGrant(input), items: invalid.items })).toBeUndefined()
    }
    const item = { rewardId: 'blue', kind: 'paint' as const, quantity: 1 }
    expect(() => createRewardGrant({ ...input, items: [item, item] })).toThrow(TypeError)
    expect(() => createRewardGrant({ ...input, items: [] })).toThrow(TypeError)
    expect(createRewardGrant({ ...input, items: [item, { ...item, kind: 'xp' }] }).items).toHaveLength(2)
  })

  it('rejects malformed and tampered stored documents', () => {
    const grant = createRewardGrant(input)
    for (const raw of [null, [], {}, { ...grant, id: 'forged' }, { ...grant, kind: 'reward-grant' },
      { ...grant, schemaVersion: 2 }, { ...grant, ttl: 60 }, { ...grant, sourceType: 'unknown' },
      { ...grant, sourceId: '' }, { ...grant, grantedAt: -1 }, { ...grant, grantedAt: 0.5 },
      { ...grant, seasonId: '' }, { ...grant, extra: true },
      { ...grant, items: [{ rewardId: 'blue', kind: 'unknown', quantity: 1 }] },
      { ...grant, items: [{ rewardId: 'blue', kind: 'paint', quantity: 1, extra: true }] }]) {
      expect(decodeRewardGrant(raw)).toBeUndefined()
    }
  })

  it('rejects unsafe identifiers and IDs exceeding the Cosmos limit', () => {
    for (const sourceId of [' ', ' leading', 'trailing ', 'a\u0000b', '\ud800', 'x'.repeat(257)]) {
      expect(() => createRewardGrant({ ...input, sourceId })).toThrow(TypeError)
    }
    expect(() => createRewardGrant({ ...input, userId: '😀'.repeat(100), sourceId: '😀'.repeat(100) })).toThrow(TypeError)
    const grant = createRewardGrant({ ...input, sourceId: '😀/valid' })
    expect(decodeRewardGrant(grant)).toEqual(grant)
  })
})
