import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../../src/infrastructure/config.js'
import type { InvocationContext } from '@azure/functions'
import { cupTrackCatalog } from '../../../src/admin/cups/adminCupTrackCatalog.js'
import { listPersonalSyncItems, readPersonalSyncItem } from '../../../src/tracks/personalSync.js'
import { prepareOwnedCupTrack, validatePublication } from '../../../src/tracks/publicationValidation.js'
import { createSyncStore } from '../../../src/tracks/personalSyncStore.js'
import { HttpError } from '../../../src/http/http.js'

const { listMarket, rankedRevision } = vi.hoisted(() => ({ listMarket: vi.fn(), rankedRevision: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../../src/admin/adminIdentity.js', () => ({ configuredAdminOwner: () => ({ subject: '1234' }) }))
vi.mock('../../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../../src/tracks/personalSyncStore.js', () => ({ createSyncStore: vi.fn() }))
vi.mock('../../../src/tracks/personalSync.js', () => ({ listPersonalSyncItems: vi.fn(), readPersonalSyncItem: vi.fn() }))
vi.mock('../../../src/tracks/publicationValidation.js', () => ({ prepareOwnedCupTrack: vi.fn(), validatePublication: vi.fn() }))
vi.mock('../../../src/moderation/publicContentSafety.js', () => ({ cosmosPublicContentSafety: vi.fn() }))
vi.mock('../../../src/marketplace/trackMarketplace.js', () => ({
  cosmosTrackMarketplace: vi.fn(),
  TrackMarketplace: class { list = listMarket; rankedRevision = rankedRevision },
}))
const config = {} as ApiConfig
const context = {} as InvocationContext
const id = 'a'.repeat(64)
const revision = 'b'.repeat(64)
const item = { id, key: 'local', hash: revision, createdAt: 1 }
const preview = { points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], closed: false, environmentId: 'grass' as const }

beforeEach(() => { vi.resetAllMocks() })

it('lists only the configured owner’s ready authored tracks, never sending payloads in listing metadata', async () => {
  vi.mocked(listPersonalSyncItems).mockResolvedValue({ items: [item, { ...item, key: 'imported' }], cursor: 'latest:next' })
  vi.mocked(readPersonalSyncItem).mockResolvedValue({ ...item, content: 'raw-private' })
  vi.mocked(prepareOwnedCupTrack).mockResolvedValueOnce({ name: 'Harbor', content: 'private-export', preview }).mockResolvedValueOnce(undefined)
  const result = await cupTrackCatalog(config, { action: 'track-list', source: 'mine', userId: 'attacker', q: 'harbor' }, context)
  expect(createSyncStore).toHaveBeenCalledWith(undefined, '1234', 'track', false)
  expect(result).toEqual({ items: [{ id, key: 'local', name: 'Harbor', author: 'You', preview }], cursor: 'latest:next' })
  expect(JSON.stringify(result)).not.toContain('private-export')
})

it('checks the exact selected private revision and rejects unready tracks', async () => {
  vi.mocked(readPersonalSyncItem).mockResolvedValue({ ...item, content: 'raw-private' })
  vi.mocked(prepareOwnedCupTrack).mockResolvedValue(undefined)
  await expect(cupTrackCatalog(config, { action: 'track-select', source: 'mine', id, key: 'local' }, context)).rejects.toMatchObject({ status: 404 })
  expect(readPersonalSyncItem).toHaveBeenCalledWith(undefined, id, 'local')
})

it('uses the moderated marketplace listing, sorting and exact revision resolver', async () => {
  listMarket.mockResolvedValue({ items: [{ trackId: id, revision, name: 'Rally', author: 'Driver', preview }], cursor: 'next' })
  expect(await cupTrackCatalog(config, { action: 'track-list', source: 'community', q: 'rally', sort: 'top' }, context))
    .toEqual({ items: [{ id, key: revision, name: 'Rally', author: 'Driver', preview }], cursor: 'next' })
  expect(listMarket).toHaveBeenCalledWith('1234', undefined, 'top', 'rally', { kind: 'race' })
  rankedRevision.mockResolvedValue({ content: 'signed-snapshot' })
  vi.mocked(validatePublication).mockResolvedValue({ valid: false, reason: 'Invalid geometry', revision, publishable: false })
  await expect(cupTrackCatalog(config, { action: 'track-select', source: 'community', id, key: revision }, context)).rejects.toMatchObject({ status: 400 })
  expect(rankedRevision).toHaveBeenCalledWith('1234', id, revision)
})


it('skips concurrently replaced tracks but propagates unexpected storage errors', async () => {
  vi.mocked(listPersonalSyncItems).mockResolvedValue({ items: [item, { ...item, key: 'other' }] })
  vi.mocked(readPersonalSyncItem).mockRejectedValueOnce(new HttpError(404, 'Sync version changed'))
    .mockResolvedValueOnce({ ...item, key: 'other', content: 'raw' })
  vi.mocked(prepareOwnedCupTrack).mockResolvedValue({ name: 'Harbor', content: 'export', preview })
  const body = { action: 'track-list', source: 'mine' }
  expect(await cupTrackCatalog(config, body, context)).toMatchObject({ items: [{ key: 'other' }] })
  vi.mocked(readPersonalSyncItem).mockRejectedValueOnce(new Error('Storage offline'))
  await expect(cupTrackCatalog(config, body, context)).rejects.toThrow('Storage offline')
})
