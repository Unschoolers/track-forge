import { afterEach, expect, it, vi } from 'vitest'
import { digest } from './trackBackup.js'
import type { Container } from '@azure/cosmos'
import { HttpError } from './http.js'
import { TrackMarketplace, publicTrackId, publicTrackVoteScore, listPublicTrackRows, type PublicTrackRow, type TrackMarketplaceStore } from './trackMarketplace.js'
import { creatorSafetyKey } from './publicContentSafety.js'
import { encodeContent } from './compressedContent.js'

vi.mock('./publicationValidation.js', () => ({ validatePublication: vi.fn() }))
import { validatePublication } from './publicationValidation.js'
afterEach(() => vi.clearAllMocks())

const content = JSON.stringify({ format: 'trackforge-track', formatVersion: 6,
  track: { id: 'local-1', name: 'Harbor', creator: { id: 'untrusted', name: 'Claimed Racer' }, points: [] } })
function fixture(): { marketplace: TrackMarketplace; rows: Map<string, PublicTrackRow>; store: TrackMarketplaceStore } {
  const rows = new Map<string, PublicTrackRow>()
  const store: TrackMarketplaceStore = {
    async publish(userId, localTrackId, source, author, authorVerified, now, preview) {
      const trackId = publicTrackId(userId, localTrackId)
      const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision: digest(source),
        name: 'Harbor', author, authorVerified, publishedAt: now, ...(preview ? { preview } : {}), payload: encodeContent(source, 6_000_000) }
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
    async readVote() { return 0 },
    async vote() { throw new Error('Not exercised by publication fixture') },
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
  await expect(marketplace.download('111', listing.trackId)).rejects.toMatchObject({ status: 403 })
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

it('looks up only the authenticated owner’s listing and rejects invalid votes', async () => {
  const { marketplace, store } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const published = await marketplace.publish('111', 'local-1', content, 10)
  expect(await marketplace.findOwned('111', 'local-1')).toMatchObject({ items: [{ trackId: published.trackId, isOwner: true }] })
  expect(await marketplace.findOwned('222', 'local-1')).toEqual({ items: [] })
  const vote = vi.spyOn(store, 'vote')
  await expect(marketplace.vote('222', published.trackId, published.revision, 2)).rejects.toMatchObject({ status: 400 })
  expect(vote).not.toHaveBeenCalled()
})

it('computes absolute vote transitions, including change and withdrawal', () => {
  expect(publicTrackVoteScore(0, 0, 1)).toBe(1)
  expect(publicTrackVoteScore(1, 1, 1)).toBe(1)
  expect(publicTrackVoteScore(1, 1, -1)).toBe(-1)
  expect(publicTrackVoteScore(-1, -1, 0)).toBe(0)
})

it('persists only the validated route thumbnail in public listing metadata', async () => {
  const { marketplace } = fixture()
  const preview = { environmentId: 'desert' as const, closed: true, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: 500 }] }
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false, preview })
  await expect(marketplace.publish('111', 'local-1', content, 10)).resolves.toMatchObject({ preview })
  const page = await marketplace.list('222')
  expect(page.items[0]).toMatchObject({ preview })
  expect(page.items[0]).not.toHaveProperty('payload')
})

it('parameterizes creator/track search before paging in each ranking phase', async () => {
  const query = vi.fn(() => ({ hasMoreResults: () => false, fetchNext: async () => ({ resources: [] }) }))
  const container = { items: { query } } as unknown as Container
  await expect(listPublicTrackRows(container, undefined, 'top', "Alex's track")).resolves.toEqual({ rows: [] })
  expect(query).toHaveBeenCalledTimes(3)
  for (const call of query.mock.calls) {
    expect(call).toEqual([{
      query: expect.stringContaining('CONTAINS(c.name, @search, true) OR CONTAINS(c.author, @search, true)'),
      parameters: [{ name: '@kind', value: 'public-track' }, { name: '@search', value: "Alex's track" }],
    }, { maxItemCount: 25 }])
  }
})

it('handles undefined results in empty ranking phases and returns the neutral tracks', async () => {
  const neutral = [{ trackId: 'neutral', name: 'Harbor' }]
  const query = vi.fn()
    .mockReturnValueOnce({ hasMoreResults: () => false, fetchNext: async () => ({ resources: undefined }) })
    .mockReturnValueOnce({ hasMoreResults: () => false, fetchNext: async () => ({ resources: neutral }) })
  const container = { items: { query } } as unknown as Container
  await expect(listPublicTrackRows(container, undefined, 'top')).resolves.toEqual({ rows: neutral, cursor: JSON.stringify({ phase: 2 }) })
  expect(query).toHaveBeenCalledTimes(2)
})

it('resumes through empty interim pages without skipping tracks', async () => {
  const rows = [{ trackId: 'positive' }]
  const fetchNext = vi.fn().mockResolvedValueOnce({ resources: undefined }).mockResolvedValueOnce({ resources: rows, continuationToken: 'next' })
  const query = vi.fn(() => ({ hasMoreResults: () => true, fetchNext }))
  const container = { items: { query } } as unknown as Container
  await expect(listPublicTrackRows(container, undefined, 'top')).resolves.toEqual({ rows, cursor: JSON.stringify({ phase: 0, token: 'next' }) })
  expect(fetchNext).toHaveBeenCalledTimes(2)
})

it('pages a simulated 10,000-track ranked catalog without fetching the entire catalog', async () => {
  const total = 10_000
  const query = vi.fn((_spec: unknown, options: { maxItemCount: number; continuationToken?: string }) => ({
    hasMoreResults: () => true,
    fetchNext: async () => {
      const start = Number(options.continuationToken ?? 0)
      const end = Math.min(start + options.maxItemCount, total)
      return { resources: Array.from({ length: end - start }, (_, i) => ({ trackId: String(start + i), score: total - start - i })),
        continuationToken: end < total ? String(end) : undefined }
    },
  }))
  const container = { items: { query } } as unknown as Container
  const first = await listPublicTrackRows(container, undefined, 'top')
  expect(first.rows).toHaveLength(25)
  expect(query).toHaveBeenCalledTimes(1)
  const second = await listPublicTrackRows(container, first.cursor, 'top')
  expect(second.rows).toHaveLength(25)
  expect(second.rows[0]?.trackId).toBe('25')
  expect(query).toHaveBeenCalledTimes(2)
  expect(query.mock.calls[1]?.[1]).toEqual({ maxItemCount: 25, continuationToken: '25' })
})

it('enforces creator blocks on listing, direct downloads and votes without affecting other viewers', async () => {
  const { marketplace, store, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, name: 'Harbor', routeKind: 'circuit',
    signatureVerified: true, signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const listing = await marketplace.publish('111', 'local-1', content, 10, 'Trusted Name')
  const blocked = new Map<string, { key: string; name: string }[]>()
  const report = vi.fn(async () => {})
  const vote = vi.fn(store.vote)
  const suspended = new Set<string>()
  const filtered = new TrackMarketplace({ ...store, vote }, validatePublication, {
    blocked: async viewer => blocked.get(viewer) ?? [],
    suspended: async creator => suspended.has(creator),
    setBlock: async (viewer, creator) => { if (typeof creator !== 'string') blocked.set(viewer, [creator]) },
    report,
  })
  await filtered.blockCreator('222', listing.trackId)
  await expect(filtered.list('222')).resolves.toEqual({ items: [] })
  await expect(filtered.download('222', listing.trackId)).rejects.toMatchObject({ status: 404 })
  await expect(filtered.vote('222', listing.trackId, listing.revision, 1)).rejects.toMatchObject({ status: 404 })
  expect(vote).not.toHaveBeenCalled()
  await expect(filtered.download('333', listing.trackId)).resolves.toHaveProperty('content', content)
  await expect(filtered.report('333', listing.trackId, { kind: 'track', reason: 'spam', revision: 'd'.repeat(64) }, 30)).rejects.toMatchObject({ status: 409 })
  await filtered.report('333', listing.trackId, { kind: 'track', reason: 'spam', revision: listing.revision }, 30)
  expect(report).toHaveBeenCalledWith('333', listing.trackId, creatorSafetyKey('111'), { kind: 'track', reason: 'spam', revision: listing.revision }, 30)
  suspended.add(creatorSafetyKey('111'))
  await expect(filtered.list('333')).resolves.toEqual({ items: [] })
  await expect(filtered.publish('111', 'local-1', content, 20, 'Trusted Name')).rejects.toMatchObject({ status: 403 })
  suspended.clear()
  const row = rows.get(listing.trackId)!
  rows.set(listing.trackId, { ...row, moderated: true })
  await expect(filtered.download('333', listing.trackId)).rejects.toMatchObject({ status: 404 })
})
