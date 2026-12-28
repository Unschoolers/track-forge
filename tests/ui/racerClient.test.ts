import { expect, it, vi } from 'vitest'
import { confirmDeleted, createRacerClient, verifyPublished } from '@/ui/admin/contentStudio/racerClient'

it('requests the exact kind across all asset pages', async () => {
  const request = vi.fn().mockResolvedValueOnce({ items: [], nextCursor: 'a/b' }).mockResolvedValueOnce({ items: [] })
  expect(await createRacerClient(request).listAssets('racer-card')).toEqual([])
  expect(request).toHaveBeenNthCalledWith(1, undefined, 'content-studio?kind=racer-card')
  expect(request).toHaveBeenNthCalledWith(2, undefined, 'content-studio?kind=racer-card&cursor=a%2Fb')
})

it('reads and verifies the exact racer revision, including unlisted Cup variants', async () => {
  const ref = { id: 'champion', revision: 'a'.repeat(64) }
  const record = { definition: { id: ref.id, label: 'Champion', avatar: { starterId: 'starter:champion' },
    cards: { Common: { car: 'blue', rarity: 'Common' } } }, revision: ref.revision, state: 'published', updatedAt: 1 }
  const request = vi.fn().mockResolvedValueOnce({ record })
    .mockResolvedValueOnce({ record: { ...record, revision: 'b'.repeat(64) } })
    .mockResolvedValueOnce({ record: { ...record, definition: { ...record.definition, id: 'other' } } })
    .mockResolvedValueOnce({ record: { ...record, revision: 'invalid' } })
  const client = createRacerClient(request)
  await expect(client.readRacer(ref)).resolves.toEqual(record)
  expect(request).toHaveBeenNthCalledWith(1, { action: 'read', ...ref }, 'racers')
  await expect(client.readRacer(ref)).rejects.toThrow('Unexpected racer revision.')
  await expect(client.readRacer(ref)).rejects.toThrow('Unexpected racer revision.')
  await expect(client.readRacer(ref)).rejects.toThrow('Invalid racer revision.')
})
it('rejects invalid deletion acknowledgements and mismatched publication', () => {
  expect(() => confirmDeleted({ deleted: true }, 'asset')).not.toThrow()
  expect(() => confirmDeleted({ deleted: false }, 'asset')).toThrow('Could not confirm asset deletion.')
  const ref = { id: 'racer', revision: 'a'.repeat(64) }
  expect(() => verifyPublished({ ...ref, state: 'published' }, ref, 'Mismatch')).not.toThrow()
  expect(() => verifyPublished({ ...ref, state: 'draft' }, ref, 'Mismatch')).toThrow('Mismatch')
  expect(() => verifyPublished({ ...ref, revision: 'b'.repeat(64), state: 'published' }, ref, 'Mismatch')).toThrow('Mismatch')
})
