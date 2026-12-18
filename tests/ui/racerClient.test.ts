// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { confirmDeleted, createRacerClient, verifyPublished } from '@/ui/admin/contentStudio/racerClient'

it('requests the exact kind across all asset pages', async () => {
  const request = vi.fn().mockResolvedValueOnce({ items: [], nextCursor: 'a/b' }).mockResolvedValueOnce({ items: [] })
  expect(await createRacerClient(request).listAssets('racer-card')).toEqual([])
  expect(request).toHaveBeenNthCalledWith(1, undefined, 'content-studio?kind=racer-card')
  expect(request).toHaveBeenNthCalledWith(2, undefined, 'content-studio?kind=racer-card&cursor=a%2Fb')
})
it('rejects invalid deletion acknowledgements and mismatched publication', () => {
  expect(() => confirmDeleted({ deleted: true }, 'asset')).not.toThrow()
  expect(() => confirmDeleted({ deleted: false }, 'asset')).toThrow('Could not confirm asset deletion.')
  const ref = { id: 'racer', revision: 'a'.repeat(64) }
  expect(() => verifyPublished({ ...ref, state: 'published' }, ref, 'Mismatch')).not.toThrow()
  expect(() => verifyPublished({ ...ref, state: 'draft' }, ref, 'Mismatch')).toThrow('Mismatch')
  expect(() => verifyPublished({ ...ref, revision: 'b'.repeat(64), state: 'published' }, ref, 'Mismatch')).toThrow('Mismatch')
})
