import { afterEach, expect, it, vi } from 'vitest'
import { digest } from './trackBackup.js'
import { HttpError } from './http.js'
import { TrackMarketplace, publicTrackId, type PublicTrackRow, type TrackMarketplaceStore } from './trackMarketplace.js'
import { encodeContent } from './compressedContent.js'

vi.mock('./publicationValidation.js', () => ({ validatePublication: vi.fn() }))
import { validatePublication } from './publicationValidation.js'
afterEach(() => vi.clearAllMocks())

const content = JSON.stringify({ format: 'trackforge-track', formatVersion: 6,
  track: { id: 'local-1', name: 'Harbor', creator: { id: 'untrusted', name: 'Claimed Racer' }, points: [] } })
function fixture(): { marketplace: TrackMarketplace; rows: Map<string, PublicTrackRow>; store: TrackMarketplaceStore } {
  const rows = new Map<string, PublicTrackRow>()
  const store: TrackMarketplaceStore = {
    async publish(userId, localTrackId, source, author, authorVerified, now) {
      const trackId = publicTrackId(userId, localTrackId)
      const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision: digest(source),
        name: 'Harbor', author, authorVerified, publishedAt: now, payload: encodeContent(source, 6_000_000) }
      rows.set(trackId, row)
      return row
    },
    async unpublish(userId, trackId) {
      const row = rows.get(trackId)
      if (!row || row.userId !== userId) throw new HttpError(404, 'Public track not found.')
      rows.delete(trackId)
    },
    async list() { return { rows: [...rows.values()] } },
    async read(trackId) { return rows.get(trackId) ?? null },
  }
  return { marketplace: new TrackMarketplace(store), rows, store }
}

it('publishes only validated ghost-ready content and derives stable opaque ownership IDs', async () => {
  const { marketplace, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const listing = await marketplace.publish('111', 'local-1', content, 10, 'Trusted Name')
  expect(listing).toMatchObject({ trackId: publicTrackId('111', 'local-1'), name: 'Harbor', author: 'Claimed Racer', authorVerified: false, isOwner: true })
  expect(listing.trackId).not.toContain('111')
  expect(listing).not.toHaveProperty('userId')
  expect(listing).not.toHaveProperty('payload')
  expect(rows.get(listing.trackId)?.userId).toBe('111')
  expect(await marketplace.publish('111', 'local-1', content, 11, null)).toMatchObject({ trackId: listing.trackId, author: 'Claimed Racer', authorVerified: false })
  expect(await marketplace.list('222')).toMatchObject({ items: [{ isOwner: false }] })
  expect((await marketplace.download('222', listing.trackId)).content).toBe(content)
})

it('rejects missing creator ghosts, incomplete tracks and mismatched local identifiers', async () => {
  const { marketplace, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: false, creatorGhostVerified: false, revision: digest(content), publishable: false })
  await expect(marketplace.publish('111', 'local-1', content, 1)).rejects.toMatchObject({ status: 400 })
  expect(rows.size).toBe(0)
  vi.mocked(validatePublication).mockResolvedValue({ valid: false, reason: 'Track is too short.', revision: digest(content), publishable: false })
  await expect(marketplace.publish('111', 'local-1', content, 1)).rejects.toMatchObject({ status: 400 })
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  await expect(marketplace.publish('111', 'spoofed-id', content, 1)).rejects.toMatchObject({ status: 400 })
  expect(rows.size).toBe(0)
})

it('does not let another account unpublish and returns only currently public rows', async () => {
  const { marketplace, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const listing = await marketplace.publish('111', 'local-1', content, 10)
  await expect(marketplace.unpublish('222', listing.trackId)).rejects.toMatchObject({ status: 404 })
  expect((await marketplace.list('222')).items).toHaveLength(1)
  await marketplace.unpublish('111', listing.trackId)
  expect((await marketplace.list('111')).items).toHaveLength(0)
  await expect(marketplace.download('111', listing.trackId)).rejects.toMatchObject({ status: 404 })
  expect(rows.size).toBe(0)
})
