import { afterEach, expect, it, vi } from 'vitest'
import type { Container } from '@azure/cosmos'
import { digest } from '../trackBackup.js'
import { encodeContent, decodeContent } from '../compressedContent.js'
import { verifyInboxRetirement } from '../publicationValidation.js'
import { commitInboxTrackRetirement, previewInboxTrackRetirement, parseRetirementRequest, recoverInboxRetirementArchive, type RetirementSnapshot } from './inboxChallengeTracksV1.js'

vi.mock('../publicationValidation.js', () => ({ verifyInboxRetirement: vi.fn() }))
afterEach(() => vi.resetAllMocks())

function fixture() {
  const maximum = 6_000_000
  const currentId = (key: string) => digest('current:' + key)
  const versionId = (key: string, hash: string, sequence: number) => digest(JSON.stringify([key, hash, sequence]))
  function row(key: string, content: string): RetirementSnapshot {
    return { id: currentId(key), key, userId: 'owner', kind: 'personal-sync', hash: digest(content),
      createdAt: 1, schemaVersion: 2, sequence: 1, _etag: key + '-etag', payload: encodeContent(content, maximum) }
  }
  const source = row('old', '{"ghost":"original"}')
  const target = row('canonical', '{"track":"canonical"}')
  const rows = new Map([[source.key, source], [target.key, target]])
  const proof = { owner: 'owner', canonicalId: target.key, fingerprint: digest('identity'), layoutHash: digest('layout'), ghostKeys: { old: 'new' } }
  vi.mocked(verifyInboxRetirement).mockResolvedValue(proof)
  const batch = vi.fn(async (_operations: unknown[], _partition: string) => ({ result: [{ statusCode: 200 }, { statusCode: 201 }, { statusCode: 200 }] }))
  const store = { container: { items: { batch } } as unknown as Container, partition: 'partition', userId: 'owner', maximum,
    latest: async (key: string) => rows.get(key) ?? null, currentId, versionId }
  const input = { sourceKey: source.key, targetKey: target.key, sourceHash: source.hash, targetHash: target.hash }
  return { source, target, rows, proof, batch, store, input }
}

it('previews without writing and verifies both authoritative payloads', async () => {
  const f = fixture()
  expect(await previewInboxTrackRetirement(f.store, f.input)).toMatchObject({ retirement: f.proof, alreadyRetired: false })
  expect(verifyInboxRetirement).toHaveBeenCalledWith('{"ghost":"original"}', '{"track":"canonical"}', 'owner')
  expect(f.batch).not.toHaveBeenCalled()
})

it('archives the exact replay and installs a conditional tombstone in the same partition batch', async () => {
  const f = fixture()
  expect(await commitInboxTrackRetirement(f.store, f.input)).toEqual(f.proof)
  const [operations, partition] = f.batch.mock.calls[0]!
  expect(partition).toBe(f.store.partition)
  expect(operations).toMatchObject([
    { operationType: 'Patch', id: f.target.id, ifMatch: f.target._etag },
    { operationType: 'Create', resourceBody: { kind: 'personal-sync-migration-backup', hash: f.source.hash, payload: f.source.payload, canonicalId: f.target.key } },
    { operationType: 'Replace', id: f.source.id, ifMatch: f.source._etag, resourceBody: { retirement: f.proof, sequence: 2 } },
  ])
  expect(decodeContent(f.source.payload, f.store.maximum)).toBe('{"ghost":"original"}')
})

it('rejects changed snapshots, cross-account rows and nonmatching signed courses without writes', async () => {
  const f = fixture()
  await expect(commitInboxTrackRetirement(f.store, { ...f.input, sourceHash: digest('changed') })).rejects.toMatchObject({ status: 409 })
  f.rows.set(f.source.key, { ...f.source, userId: 'other' })
  await expect(commitInboxTrackRetirement(f.store, f.input)).rejects.toMatchObject({ status: 409 })
  f.rows.set(f.source.key, f.source)
  vi.mocked(verifyInboxRetirement).mockResolvedValue(undefined)
  await expect(commitInboxTrackRetirement(f.store, f.input)).rejects.toMatchObject({ status: 409 })
  expect(f.batch).not.toHaveBeenCalled()
})

it('reports a conditional batch conflict and retries an already committed retirement without writing', async () => {
  const f = fixture()
  f.batch.mockResolvedValueOnce({ result: [{ statusCode: 412 }, { statusCode: 424 }, { statusCode: 424 }] })
  await expect(commitInboxTrackRetirement(f.store, f.input)).rejects.toMatchObject({ status: 409 })
  f.rows.set(f.source.key, { ...f.source, retirement: f.proof })
  expect(await commitInboxTrackRetirement(f.store, f.input)).toEqual(f.proof)
  expect(f.batch).toHaveBeenCalledOnce()
})

it('rejects self retirement and invalid hashes', () => {
  const { input } = fixture()
  expect(() => parseRetirementRequest({ ...input, targetKey: input.sourceKey })).toThrow()
  expect(() => parseRetirementRequest({ ...input, sourceHash: 'invalid' })).toThrow()
})

it('recovers the exact archive by the authenticated tombstone and rejects corrupt or foreign archives', async () => {
  const f = fixture()
  f.rows.set(f.source.key, { ...f.source, retirement: f.proof, retiredSourceHash: f.source.hash })
  const id = digest(JSON.stringify(['inbox-track-migration-backup-v1', f.source.key, f.source.hash]))
  const archive = { id, trackId: f.store.partition, userId: 'owner', kind: 'personal-sync-migration-backup',
    key: f.source.key, hash: f.source.hash, canonicalId: f.target.key, payload: f.source.payload }
  const read = vi.fn(async () => ({ resource: archive }))
  const item = vi.fn(() => ({ read }))
  const store = { ...f.store, container: { item } as unknown as Container }
  expect(await recoverInboxRetirementArchive(store, f.source.key)).toEqual({ key: f.source.key, hash: f.source.hash,
    content: '{"ghost":"original"}', retirement: f.proof })
  expect(item).toHaveBeenCalledWith(id, f.store.partition)
  await expect(recoverInboxRetirementArchive({ ...store, userId: 'other' }, f.source.key)).rejects.toMatchObject({ status: 404 })
  read.mockResolvedValueOnce({ resource: { ...archive, userId: 'other' } })
  await expect(recoverInboxRetirementArchive(store, f.source.key)).rejects.toThrow('Invalid retired track archive')
})
