import { afterEach, expect, it, vi } from 'vitest'
import { createActiveRetirements } from '@/application/progression/activeRetirements'
import { INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import { asTrackId } from '@/domain/model'
import type { KeyValueStore, TrackStore } from '@/application/ports/storage'

const layoutHash = 'a'.repeat(64)
const owner = 'account-1'
const mockIdentity = vi.hoisted(() => ({ layout: vi.fn(() => ({})), hash: vi.fn(async () => 'a'.repeat(64)) }))
vi.mock('@/application/library/challengeCourseIdentity', async importOriginal => ({
  ...(await importOriginal<typeof import('@/application/library/challengeCourseIdentity')>()),
  challengeCourseLayout: mockIdentity.layout,
  hashCourseLayout: mockIdentity.hash,
}))
afterEach(() => { vi.clearAllMocks() })

const retirement = (overrides: Partial<InboxTrackRetirement> = {}): InboxTrackRetirement => ({
  owner, canonicalId: asTrackId('canonical'), fingerprint: 'b'.repeat(64), layoutHash,
  ghostKeys: {}, ...overrides,
})
const journal = (value: InboxTrackRetirement = retirement()) => JSON.stringify({ legacy: value })

function setup(options: { revision?: number; missingRevision?: boolean } = {}) {
  const values = new Map([[INBOX_RETIREMENTS_KEY, '{}'], [inboxRetirementsForOwnerKey(owner), journal()]])
  const storage = { get: (key: string) => values.get(key) ?? null, set: (key: string, value: string) => { values.set(key, value); return true }, remove: (key: string) => { values.delete(key); return true } } as KeyValueStore
  let revision = options.revision ?? 1
  const tracks = {
    find: vi.fn((id: string) => id === 'canonical' ? { id: 'canonical' } as ReturnType<TrackStore['find']> : undefined),
    ...(options.missingRevision ? {} : { syncRevision: () => revision }),
  }
  const pinned = new Set<string>()
  let remote: { key: string }[] = []
  const active = createActiveRetirements({ owner, storage, tracks, pinned, remoteRetirements: () => remote })
  return { active, storage, tracks, pinned, setRemote: (rows: { key: string }[]) => { remote = rows }, setRevision: (value: number) => { revision = value } }
}

it('reuses the same validated mapping while revisions and owner journals stay unchanged', async () => {
  const f = setup()
  const first = await f.active()
  const finds = f.tracks.find.mock.calls.length
  const second = await f.active()
  expect(second).toBe(first)
  expect(second.get('legacy')?.canonicalId).toBe('canonical')
  expect(mockIdentity.hash).toHaveBeenCalledTimes(1)
  expect(f.tracks.find).toHaveBeenCalledTimes(finds)
})

it('does not cache when the track store has no sync revision', async () => {
  const f = setup({ missingRevision: true })
  await f.active()
  await f.active()
  expect(mockIdentity.hash).toHaveBeenCalledTimes(2)
})

it('invalidates for owner retirement storage changes and pinned or remote destinations', async () => {
  const f = setup()
  expect((await f.active()).has('legacy')).toBe(true)
  f.pinned.add('legacy')
  expect((await f.active()).has('legacy')).toBe(false)
  f.pinned.clear()
  f.setRemote([{ key: 'canonical' }])
  expect((await f.active()).has('legacy')).toBe(false)
  f.setRemote([])
  f.storage.set(inboxRetirementsForOwnerKey(owner), journal(retirement({ layoutHash: 'c'.repeat(64) })))
  expect((await f.active()).has('legacy')).toBe(false)
  expect(mockIdentity.hash).toHaveBeenCalledTimes(2)
})

it('rechecks after asynchronous layout hashing before caching a mapping', async () => {
  const f = setup()
  let resolveFirst!: (value: string) => void
  mockIdentity.hash.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
  const pending = f.active()
  await Promise.resolve()
  f.setRevision(2)
  resolveFirst(layoutHash)
  const result = await pending
  expect(result.has('legacy')).toBe(true)
  expect(mockIdentity.hash).toHaveBeenCalledTimes(2)
  expect(await f.active()).toBe(result)
})

it('retries an in-flight mapping when pinned state changes during hashing', async () => {
  const f = setup()
  let resolveFirst!: (value: string) => void
  mockIdentity.hash.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
  const pending = f.active()
  await Promise.resolve()
  f.pinned.add('legacy')
  resolveFirst(layoutHash)
  expect((await pending).has('legacy')).toBe(false)
  expect(mockIdentity.hash).toHaveBeenCalledOnce()
})
