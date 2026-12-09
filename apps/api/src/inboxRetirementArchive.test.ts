import { expect, it, vi } from 'vitest'
import type { Container } from '@azure/cosmos'
import { digest } from './trackBackup.js'
import { encodeContent } from './compressedContent.js'
import { recoverInboxRetirementArchive } from './inboxRetirementArchive.js'

it('recovers the exact archive by the authenticated tombstone and rejects corrupt or foreign archives', async () => {
  const key = 'old', content = '{"ghost":"original"}', maximum = 6_000_000, userId = 'owner', partition = 'partition'
  const hash = digest(content)
  const proof = { owner: userId, canonicalId: 'canonical', fingerprint: digest('identity'), layoutHash: digest('layout'), ghostKeys: { old: 'new' } }
  const payload = encodeContent(content, maximum)
  const source = { key, hash, userId, retirement: proof, retiredSourceHash: hash, payload }
  const id = digest(JSON.stringify(['inbox-track-migration-backup-v1', key, hash]))
  const archive = { id, trackId: partition, userId, kind: 'personal-sync-migration-backup', key, hash, canonicalId: proof.canonicalId, payload }
  const read = vi.fn(async () => ({ resource: archive }))
  const item = vi.fn(() => ({ read }))
  const store = { partition, userId, maximum, latest: async () => source, container: { item } as unknown as Container }
  expect(await recoverInboxRetirementArchive(store, key)).toEqual({ key, hash, content, retirement: proof })
  expect(item).toHaveBeenCalledWith(id, partition)
  await expect(recoverInboxRetirementArchive({ ...store, userId: 'other' }, key)).rejects.toMatchObject({ status: 404 })
  read.mockResolvedValueOnce({ resource: { ...archive, userId: 'other' } })
  await expect(recoverInboxRetirementArchive(store, key)).rejects.toThrow('Invalid retired track archive')
  read.mockResolvedValueOnce({ resource: { ...archive, payload: encodeContent('{"ghost":"changed"}', maximum) } })
  await expect(recoverInboxRetirementArchive(store, key)).rejects.toThrow('Corrupted private migration snapshot')
})
