import { expect, it, vi } from 'vitest'
import type { Container } from '@azure/cosmos'
import { digest } from '../trackBackup.js'
import { encodeContent } from '../compressedContent.js'
import { archiveId, type RetirementSnapshot, type RetirementStore } from './inboxChallengeTracksV1.js'
import { deleteArchivedHistoryDuplicate, previewArchivedHistoryDuplicate } from './inboxChallengeHistoryV1.js'

function fixture() {
  const key = 'old'
  const content = '{"track":"legacy"}'
  const hash = digest(content)
  const id = digest(JSON.stringify(['track', key, hash]))
  const partition = 'private-partition'
  const userId = '111'
  const maximum = 6_000_000
  const retirement = { owner: userId, canonicalId: 'canonical', fingerprint: 'a'.repeat(64), layoutHash: 'b'.repeat(64), ghostKeys: {} }
  const row = { key, id, hash, userId, kind: 'personal-sync', createdAt: 1, _etag: 'etag1', payload: encodeContent(content, maximum) }
  const archived = { id: archiveId(key, hash), trackId: partition, userId, kind: 'personal-sync-migration-backup',
    key, hash, canonicalId: 'canonical', payload: row.payload }
  const rows = new Map<string, unknown>([[id, row], [archived.id, archived]])
  const fence = { ...row, id: 'fence', kind: 'personal-sync' as const, retirement, retiredSourceHash: hash }
  const remove = vi.fn(async (address: string, _options: unknown) => { rows.delete(address) })
  const store: RetirementStore = {
    container: { item: (address: string, _partition: string) => ({
      read: async () => ({ resource: rows.get(address) }), delete: (options: unknown) => remove(address, options),
    }) } as unknown as Container, userId, partition, maximum,
    latest: async () => fence as RetirementSnapshot, currentId: digest, versionId: digest,
  }
  return { store, row, archived, rows, remove, key, hash, id }
}

it('does not write during preview and deletes only the exact archived bytes using an ETag', async () => {
  const f = fixture()
  const plan = await previewArchivedHistoryDuplicate(f.store, f.key, f.hash)
  expect(plan).toMatchObject({ id: f.id, etag: 'etag1' })
  expect(f.remove).not.toHaveBeenCalled()
  expect(await deleteArchivedHistoryDuplicate(f.store, plan!)).toBe(true)
  expect(f.remove).toHaveBeenCalledWith(f.id, { accessCondition: { type: 'IfMatch', condition: 'etag1' } })
  expect(f.rows.has(f.archived.id)).toBe(true)
  expect(await deleteArchivedHistoryDuplicate(f.store, plan!)).toBe(false)
})

it('retains history if the archive is missing, foreign, or its source changed after approval', async () => {
  const f = fixture()
  const plan = (await previewArchivedHistoryDuplicate(f.store, f.key, f.hash))!
  f.rows.delete(f.archived.id)
  await expect(deleteArchivedHistoryDuplicate(f.store, plan)).rejects.toThrow('Invalid retired track archive')
  f.rows.set(f.archived.id, { ...f.archived, userId: '222' })
  await expect(deleteArchivedHistoryDuplicate(f.store, plan)).rejects.toThrow('Invalid retired track archive')
  f.rows.set(f.archived.id, f.archived)
  f.rows.set(f.id, { ...f.row, _etag: 'new-etag' })
  await expect(deleteArchivedHistoryDuplicate(f.store, plan)).rejects.toMatchObject({ status: 409 })
  expect(f.remove).not.toHaveBeenCalled()
})
