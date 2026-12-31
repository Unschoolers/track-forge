import { describe, expect, it, vi } from 'vitest'
import { collectPersonalSyncMetadata } from '@/application/progression/personalSyncMetadata'
import { createPersonalSyncDiagnostics } from '@/application/progression/personalSyncDiagnostics'
import type { PersonalSyncItem, PersonalSyncPage, PersonalSyncRetirement } from '@/application/progression/cloudProgressWire'
import { asTrackId } from '@/domain/model'

function item(id: string, key: string, createdAt: number): PersonalSyncItem {
  return { id, key, createdAt, hash: 'a'.repeat(64) }
}

function retirement(key: string, canonicalId: string): PersonalSyncRetirement {
  return { key, sourceHash: 'a'.repeat(64), retirement: {
    owner: 'owner', canonicalId: asTrackId(canonicalId), fingerprint: 'b'.repeat(64), layoutHash: 'c'.repeat(64), ghostKeys: {},
  } }
}

describe('personal sync metadata', () => {
  it('keeps the latest version per key across pages, resolving ties by id and retaining listing order', async () => {
    const pages: PersonalSyncPage[] = [
      { items: [item('a', 'first', 1), item('b', 'second', 2)], cursor: 'next' },
      { items: [item('c', 'first', 1), item('z', 'second', 1), item('d', 'third', 3)] },
    ]
    const listPersonal = vi.fn(async () => pages.shift() ?? { items: [] })
    const diagnostics = createPersonalSyncDiagnostics(false, false)
    const check = vi.fn()
    const result = await collectPersonalSyncMetadata('score', { listPersonal, check, diagnostics })
    expect([...result.latest.values()].map(row => row.id)).toEqual(['c', 'b', 'd'])
    expect(listPersonal).toHaveBeenNthCalledWith(1, 'score', undefined, undefined)
    expect(listPersonal).toHaveBeenNthCalledWith(2, 'score', 'next', undefined)
    expect(check).toHaveBeenCalledTimes(4)
    expect(diagnostics.kinds.score).toMatchObject({ metadataPages: 2, listed: 3 })
  })

  it('pins terminal retirement destinations across track pages', async () => {
    const pages: PersonalSyncPage[] = [
      { items: [], retirements: [retirement('old', 'middle')], cursor: 'next' },
      { items: [], retirements: [retirement('middle', 'canonical')] },
    ]
    const diagnostics = createPersonalSyncDiagnostics(false, false)
    const result = await collectPersonalSyncMetadata('track', {
      listPersonal: async () => pages.shift() ?? { items: [] }, check: () => undefined, diagnostics,
    })
    expect([...result.pinned]).toEqual(['canonical'])
    expect(result.retirements).toHaveLength(2)
    expect(diagnostics).toMatchObject({ retirementRows: 2, pinnedTracks: 1 })
  })

  it('requires Drift capability on every page, retaining regular tracks during a mixed rollout', async () => {
    const pages: PersonalSyncPage[] = [
      { items: [{ ...item('a', 'drift', 1), drift: true }], driftTrackSync: 1, cursor: 'next' },
      { items: [item('b', 'race', 2)] },
    ]
    const result = await collectPersonalSyncMetadata('track', {
      listPersonal: async () => pages.shift() ?? { items: [] }, check: () => undefined,
      diagnostics: createPersonalSyncDiagnostics(false, false),
    })
    expect(result.driftTrackSync).toBe(false)
    expect([...result.latest.keys()]).toEqual(['race'])
  })

  it('rejects repeated cursors rather than looping', async () => {
    const listPersonal = vi.fn(async () => ({ items: [], cursor: 'repeat' }))
    await expect(collectPersonalSyncMetadata('ghost', {
      listPersonal, check: () => undefined, diagnostics: createPersonalSyncDiagnostics(false, false),
    })).rejects.toThrow('Repeated cloud sync cursor.')
    expect(listPersonal).toHaveBeenCalledTimes(2)
  })

  it('checks account validity after a page resolves and stops before another request', async () => {
    let active = true
    const listPersonal = vi.fn(async () => {
      active = false
      return { items: [item('a', 'track', 1)], cursor: 'next' }
    })
    await expect(collectPersonalSyncMetadata('track', {
      listPersonal, check: () => { if (!active) throw new Error('Account changed') },
      diagnostics: createPersonalSyncDiagnostics(false, false),
    })).rejects.toThrow('Account changed')
    expect(listPersonal).toHaveBeenCalledOnce()
  })
})
