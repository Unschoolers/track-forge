import { expect, it } from 'vitest'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'

it('distinguishes an inaccessible store from a missing key without changing legacy reads', () => {
  const backing = { getItem: () => { throw new Error('blocked') } } as unknown as Storage
  const storage = new BrowserStorage(backing)
  expect(storage.getChecked('pending')).toEqual({ ok: false })
  expect(storage.get('pending')).toBeNull()
})
