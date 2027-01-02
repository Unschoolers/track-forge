import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { afterEach, expect, it, vi } from 'vitest'
import { digest } from '../../src/tracks/trackBackup.js'
import type { Container } from '@azure/cosmos'
import { HttpError } from '../../src/http/http.js'
import { TrackMarketplace, publicTrackId, publicTrackVoteScore, listPublicTrackRows, reservePublicTrackCode, backfillPublicTrackDiscovery, type PublicTrackRow, type TrackMarketplaceStore } from '../../src/marketplace/trackMarketplace.js'
import { creatorSafetyKey } from '../../src/moderation/publicContentSafety.js'
import { encodeContent } from '../../src/infrastructure/compressedContent.js'

vi.mock('../../src/tracks/publicationValidation.js', () => ({ validatePublication: vi.fn() }))
import { validatePublication } from '../../src/tracks/publicationValidation.js'
afterEach(() => vi.clearAllMocks())

const content = JSON.stringify({ format: 'trackforge-track', formatVersion: 6,
  track: { id: 'local-1', name: 'Harbor', creator: { id: 'untrusted', name: 'Claimed Racer' }, points: [] } })
const validatedTrack = { id: 'local-1', name: 'Harbor', creator: { name: 'Claimed Racer' }, environmentId: 'desert',
  creatorChallenge: { time: 59 }, tags: ['technical', 'jumps'] }
function fixture(): { marketplace: TrackMarketplace; rows: Map<string, PublicTrackRow>; store: TrackMarketplaceStore } {
  const rows = new Map<string, PublicTrackRow>()
  const store: TrackMarketplaceStore = {
    async publish(userId, localTrackId, source, { author, authorVerified, now, preview, discovery }) {
      const trackId = publicTrackId(userId, localTrackId)
      const row: PublicTrackRow = { id: 'published', trackId, userId, localTrackId, kind: 'public-track', revision: digest(source),
        shortCode: 'HBR42', discoveryVersion: 1, name: discovery?.name ?? 'Harbor', author, authorVerified, publishedAt: now,
        ...(discovery?.ghostTime ? { ghostTime: discovery.ghostTime } : {}), ...(discovery?.tags ? { tags: discovery.tags } : {}),
        ...(preview ? { preview } : {}), payload: encodeContent(source, 6_000_000) }
      rows.set(trackId, row)
      return row
    },
    async unpublish(userId, trackId) {
      const row = rows.get(trackId)
      if (!row || row.userId !== userId) throw new HttpError(404, 'Public track not found.')
      rows.delete(trackId)
    },
    async list(_cursor, _sort, _search, filters) { return { rows: [...rows.values()].filter(row => !filters?.creatorOwner || row.userId === filters.creatorOwner) } },
    async read(trackId) { return rows.get(trackId) ?? null },
    async readVote() { return 0 },
    async vote(_userId, trackId, _revision, _value, visible) {
      const row = rows.get(trackId)
      if (!row || !await visible(row)) throw new HttpError(404, 'Public track not found.')
      throw new Error('Vote persistence is outside this fixture.')
    },
  }
  return { marketplace: new TrackMarketplace(store), rows, store }
}

it('publishes only validated ghost-ready content and derives stable opaque ownership IDs', async () => {
  const { marketplace, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const listing = await marketplace.publish('111', 'local-1', content, 10, 'Trusted Name')
  expect(listing).toMatchObject({ trackId: publicTrackId('111', 'local-1'), shortCode: 'HBR42', ghostTime: 59,
    tags: ['technical', 'jumps'], name: 'Harbor', author: 'Claimed Racer', authorVerified: false, isOwner: true })
  expect(listing.trackId).not.toContain('111')
  expect(listing).not.toHaveProperty('userId')
  expect(listing).not.toHaveProperty('payload')
  expect(rows.get(listing.trackId)?.userId).toBe('111')
  expect(await marketplace.publish('111', 'local-1', content, 11, null)).toMatchObject({ trackId: listing.trackId, author: 'Claimed Racer', authorVerified: false })
  expect(await marketplace.list('222')).toMatchObject({ items: [{ isOwner: false }] })
  expect((await marketplace.download('222', listing.trackId)).content).toBe(content)
  await expect(marketplace.download('111', listing.trackId)).rejects.toMatchObject({ status: 403 })
})

it('browses the exact publishing account rather than creators with identical labels', async () => {
  const { marketplace, store, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const first = await marketplace.publish('111', 'local-1', content, 10)
  await marketplace.publish('222', 'local-1', content, 11)
  expect(await marketplace.resolveCreator('333', first.trackId)).toBe('111')
  const page = await marketplace.listByCreator('333', first.trackId)
  expect(page.creatorOf).toBe(first.trackId)
  expect(page.items.map(item => item.trackId)).toEqual([first.trackId])
  expect(page.items[0]).not.toHaveProperty('userId')
  expect(page.items[0]).not.toHaveProperty('payload')
  const row = requireFixture(rows.get(first.trackId))
  rows.set(first.trackId, { ...row, moderated: true })
  await expect(marketplace.listByCreator('333', first.trackId)).rejects.toMatchObject({ status: 404 })
  await expect(marketplace.resolveCreator('333', first.trackId)).rejects.toMatchObject({ status: 404 })
  const blocked = new TrackMarketplace(store, undefined, {
    blocked: async () => [{ key: creatorSafetyKey('222'), name: 'Claimed Racer' }],
    suspended: async () => false, suspendedAmong: async () => new Set(), setBlock: vi.fn(), report: vi.fn(),
  })
  await expect(blocked.listByCreator('333', publicTrackId('222', 'local-1'))).rejects.toMatchObject({ status: 404 })
  await expect(blocked.resolveCreator('333', publicTrackId('222', 'local-1'))).rejects.toMatchObject({ status: 404 })
})

it('binds creator filters to opaque pagination scope and parameterized queries', async () => {
  const query = vi.fn(() => ({ hasMoreResults: () => true, fetchNext: async () => ({ resources: [], continuationToken: 'next' }) }))
  const container = { items: { query } } as unknown as Container
  const page = await listPublicTrackRows(container, undefined, 'new', '', { creatorOwner: '123456789' })
  expect(query).toHaveBeenCalledWith({ query: expect.stringContaining('c.userId = @creatorOwner'),
    parameters: expect.arrayContaining([{ name: '@creatorOwner', value: '123456789' }]) }, { maxItemCount: 25 })
  expect(page.cursor).not.toContain('123456789')
  await expect(listPublicTrackRows(container, page.cursor, 'new', '', { creatorOwner: '987654321' })).rejects.toMatchObject({ status: 400 })
})

it('authorizes the exact currently visible public revision for a ranked race', async () => {
  const { marketplace, rows, store } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const published = await marketplace.publish('111', 'local-1', content, 10)
  const blocked = new Set<string>()
  const suspended = new Set<string>()
  const ranked = new TrackMarketplace(store, validatePublication, {
    blocked: async viewer => blocked.has(viewer) ? [{ key: creatorSafetyKey('111'), name: 'Creator' }] : [],
    suspended: async key => suspended.has(key), suspendedAmong: async keys => new Set(keys.filter(key => suspended.has(key))),
    setBlock: async () => {}, report: async () => {},
  })
  await expect(ranked.rankedRevision('222', published.trackId, published.revision)).resolves.toMatchObject({
    publisher: '111', trackId: published.trackId, revision: published.revision, content,
  })
  await expect(ranked.rankedRevision('111', published.trackId, published.revision)).resolves.toMatchObject({ publisher: '111' })
  await expect(ranked.rankedRevision('222', published.trackId, digest('other'))).rejects.toMatchObject({ status: 404 })
  blocked.add('222')
  await expect(ranked.rankedRevision('222', published.trackId, published.revision)).rejects.toMatchObject({ status: 404 })
  blocked.clear()
  suspended.add(creatorSafetyKey('222'))
  await expect(ranked.rankedRevision('222', published.trackId, published.revision)).rejects.toMatchObject({ status: 403 })
  suspended.clear()
  suspended.add(creatorSafetyKey('111'))
  await expect(ranked.rankedRevision('222', published.trackId, published.revision)).rejects.toMatchObject({ status: 404 })
  suspended.clear()
  const row = requireFixture(rows.get(published.trackId))
  rows.set(published.trackId, { ...row, moderated: true })
  await expect(ranked.rankedRevision('222', published.trackId, published.revision)).rejects.toMatchObject({ status: 404 })
  rows.delete(published.trackId)
  await expect(ranked.rankedRevision('222', published.trackId, published.revision)).rejects.toMatchObject({ status: 404 })
  await expect(marketplace.rankedRevision('222', published.trackId, published.revision)).rejects.toThrow('safety')
})

it('rejects missing creator ghosts, incomplete tracks and mismatched local identifiers', async () => {
  const { marketplace, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: false, creatorGhostVerified: false, revision: digest(content), publishable: false })
  await expect(marketplace.publish('111', 'local-1', content, 1)).rejects.toMatchObject({ status: 400 })
  expect(rows.size).toBe(0)
  vi.mocked(validatePublication).mockResolvedValue({ valid: false, reason: 'Track is too short.', revision: digest(content), publishable: false })
  await expect(marketplace.publish('111', 'local-1', content, 1)).rejects.toMatchObject({ status: 400 })
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
    signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  await expect(marketplace.publish('111', 'spoofed-id', content, 1)).rejects.toMatchObject({ status: 400 })
  expect(rows.size).toBe(0)
})

it('does not let another account unpublish and returns only currently public rows', async () => {
  const { marketplace, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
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
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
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
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit', signatureVerified: true,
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
  await expect(listPublicTrackRows(container, undefined, 'top')).resolves.toEqual({ rows: neutral, cursor: expect.stringContaining('"phase":2') })
  expect(query).toHaveBeenCalledTimes(2)
})

it('resumes through empty interim pages without skipping tracks', async () => {
  const rows = [{ trackId: 'positive' }]
  const fetchNext = vi.fn().mockResolvedValueOnce({ resources: undefined }).mockResolvedValueOnce({ resources: rows, continuationToken: 'next' })
  const query = vi.fn(() => ({ hasMoreResults: () => true, fetchNext }))
  const container = { items: { query } } as unknown as Container
  await expect(listPublicTrackRows(container, undefined, 'top')).resolves.toEqual({ rows, cursor: expect.stringContaining('"token":"next"') })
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

it('applies discovery filters and exact hash-prefixed codes before pagination', async () => {
  const query = vi.fn(() => ({ hasMoreResults: () => false, fetchNext: async () => ({ resources: [] }) }))
  const container = { items: { query } } as unknown as Container
  await listPublicTrackRows(container, undefined, 'new', '#abcde', { environment: 'desert', duration: 'medium', tags: ['technical', 'jumps'] })
  const [spec, options] = query.mock.calls[0] ?? []
  expect(spec?.query).toContain('c.shortCode = @code')
  expect(spec?.query).toContain('c.preview.environmentId = @environment')
  expect(spec?.query).toContain('c.ghostTime >= 60 AND c.ghostTime <= 180')
  expect(spec?.query).toContain('ARRAY_CONTAINS(c.tags, @tag0) AND ARRAY_CONTAINS(c.tags, @tag1)')
  expect(spec?.query.indexOf('@tag1')).toBeLessThan(spec?.query.indexOf('ORDER BY'))
  expect(spec?.parameters).toEqual([
    { name: '@kind', value: 'public-track' }, { name: '@search', value: 'ABCDE' }, { name: '@code', value: 'ABCDE' },
    { name: '@environment', value: 'desert' }, { name: '@tag0', value: 'technical' }, { name: '@tag1', value: 'jumps' },
  ])
  expect(options).toEqual({ maxItemCount: 25 })
})

it('filters course disciplines before pagination and binds cursors to the selected discipline', async () => {
  const query = vi.fn((_spec: { query: string }) => ({ hasMoreResults: () => false,
    fetchNext: async () => ({ resources: [], continuationToken: 'next' }) }))
  const container = { items: { query } } as unknown as Container
  const drift = await listPublicTrackRows(container, undefined, 'new', '', { kind: 'drift' })
  expect(query.mock.calls[0]?.[0].query).toContain('AND IS_DEFINED(c.drift) ORDER BY')
  await expect(listPublicTrackRows(container, drift.cursor, 'new', '', { kind: 'all' })).rejects.toMatchObject({ status: 400 })
  await listPublicTrackRows(container, undefined, 'new')
  expect(query.mock.calls[1]?.[0].query).toContain('AND NOT IS_DEFINED(c.drift) ORDER BY')
  await listPublicTrackRows(container, undefined, 'new', '', { kind: 'all' })
  expect(query.mock.calls[2]?.[0].query).not.toContain('IS_DEFINED(c.drift)')
})

function codeIndexContainer() {
  const documents = new Map<string, Record<string, unknown>>()
  const address = (partition: string, id: string) => `${partition}:${id}`
  const create = vi.fn(async (document: Record<string, unknown>) => {
    const key = address(String(document.trackId), String(document.id))
    if (documents.has(key)) throw { statusCode: 409 }
    documents.set(key, document)
    return { resource: document }
  })
  const container = {
    items: { create },
    item: (id: string, partition: string) => ({
      read: async () => {
        const resource = documents.get(address(partition, id))
        if (!resource) throw { statusCode: 404 }
        return { resource }
      },
    }),
  } as unknown as Container
  return { container, documents, create }
}

it('resolves concurrent public-code collisions and returns the durable claim on republish', async () => {
  const { container, documents } = codeIndexContainer()
  const candidate = (trackId: string, attempt: number) => attempt === 0 ? 'ABCDE' : trackId === 'track-a' ? 'AAAAA' : 'BBBBB'
  const [first, second] = await Promise.all([
    reservePublicTrackCode(container, 'track-a', 'owner-a', undefined, candidate),
    reservePublicTrackCode(container, 'track-b', 'owner-b', undefined, candidate),
  ])
  expect(first).not.toBe(second)
  expect(['ABCDE', 'AAAAA', 'BBBBB']).toContain(first)
  expect(['ABCDE', 'AAAAA', 'BBBBB']).toContain(second)
  expect(await reservePublicTrackCode(container, 'track-a', 'owner-a', first, candidate)).toBe(first)
  expect(documents.get('track-a:public-code-claim')).toMatchObject({ code: first, userId: 'owner-a' })
  expect(documents.get('track-b:public-code-claim')).toMatchObject({ code: second, userId: 'owner-b' })
})

it('recovers when an index create commits but its response is lost before the claim is saved', async () => {
  const { container, documents, create } = codeIndexContainer()
  const createDocument = create.getMockImplementation()
  let loseResponse = true
  create.mockImplementation(async document => {
    const result = await createDocument?.(document)
    if (document.kind === 'public-track-code-index' && loseResponse) { loseResponse = false; throw new Error('simulated lost response') }
    return result
  })
  await expect(reservePublicTrackCode(container, 'track-retry', 'owner')).rejects.toThrow('simulated lost response')
  const recovered = await reservePublicTrackCode(container, 'track-retry', 'owner')
  expect(documents.get('track-retry:public-code-claim')).toMatchObject({ code: recovered, userId: 'owner' })
  await expect(reservePublicTrackCode(container, 'track-retry', 'different-owner', recovered)).rejects.toThrow('Invalid public track code claim.')
})

it('backfills legacy listings by bounded resumable pages without skipping a page tail', async () => {
  const legacyRows = ['one', 'two', 'three'].map((key, index): PublicTrackRow => {
    const trackId = digest(key)
    return { id: 'published', trackId, userId: `owner-${key}`, localTrackId: key, kind: 'public-track', revision: digest(content),
      name: 'Old name', author: 'Creator', authorVerified: false, publishedAt: index, _etag: String(index), payload: encodeContent(content, 6_000_000) }
  })
  const calls: { options?: { maxItemCount: number; continuationToken?: string } }[] = []
  const container = { items: { query: vi.fn((_spec: unknown, options: { maxItemCount: number; continuationToken?: string }) => {
    calls.push({ options })
    let fetched = false
    return { hasMoreResults: () => !fetched, fetchNext: async () => {
      fetched = true
      const start = options.continuationToken === 'after-two' ? 2 : 0
      const resources = legacyRows.slice(start, start + options.maxItemCount)
      return { resources, ...(start + resources.length < legacyRows.length ? { continuationToken: 'after-two' } : {}) }
    } }
  }) } } as unknown as Container
  const validate = vi.fn(async () => ({ valid: true as const, track: validatedTrack, name: 'Harbor', routeKind: 'circuit',
    signatureVerified: true, signedReply: true, creatorGhostVerified: true,
    preview: { environmentId: 'desert' as const, closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] } }))
  const first = await backfillPublicTrackDiscovery(container, 2, false, undefined, validate)
  expect(first).toMatchObject({ inspected: 2, updated: 2, skipped: 0, cursor: 'after-two' })
  const second = await backfillPublicTrackDiscovery(container, 2, false, first.cursor, validate)
  expect(second).toMatchObject({ inspected: 1, updated: 1, skipped: 0 })
  expect(second).not.toHaveProperty('cursor')
  expect(calls.map(call => call.options)).toEqual([{ maxItemCount: 2 }, { maxItemCount: 2, continuationToken: 'after-two' }])
})

it('rejects corrupt legacy backfill content before validation or any write', async () => {
  const row: PublicTrackRow = { id: 'published', trackId: digest('corrupt'), userId: 'owner-corrupt',
    localTrackId: 'corrupt', kind: 'public-track', revision: digest('different content'),
    name: 'Legacy', author: 'Creator', authorVerified: false, publishedAt: 1, _etag: '1',
    payload: encodeContent(content, 6_000_000) }
  const create = vi.fn()
  const item = vi.fn()
  const query = vi.fn(() => ({ hasMoreResults: () => true, fetchNext: async () => ({ resources: [row] }) }))
  const container = { items: { query, create }, item } as unknown as Container
  const validate = vi.fn<typeof validatePublication>()
  await expect(backfillPublicTrackDiscovery(container, 1, true, undefined, validate))
    .rejects.toThrow('Legacy public track content is corrupted.')
  expect(validate).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
  expect(item).not.toHaveBeenCalled()
})

it('enforces creator blocks on listing, direct downloads and votes without affecting other viewers', async () => {
  const { marketplace, store, rows } = fixture()
  vi.mocked(validatePublication).mockResolvedValue({ valid: true, track: validatedTrack, name: 'Harbor', routeKind: 'circuit',
    signatureVerified: true, signedReply: true, creatorGhostVerified: true, revision: digest(content), publishable: false })
  const listing = await marketplace.publish('111', 'local-1', content, 10, 'Trusted Name')
  const blocked = new Map<string, { key: string; name: string }[]>()
  const report = vi.fn(async () => {})
  const suspended = new Set<string>()
  const filtered = new TrackMarketplace(store, validatePublication, {
    blocked: async viewer => blocked.get(viewer) ?? [],
    suspended: async creator => suspended.has(creator),
    suspendedAmong: async keys => new Set(keys.filter(key => suspended.has(key))),
    setBlock: async (viewer, creator) => { if (typeof creator !== 'string') blocked.set(viewer, [creator]) },
    report,
  })
  await filtered.blockCreator('222', listing.trackId)
  await expect(filtered.list('222')).resolves.toEqual({ items: [] })
  await expect(filtered.download('222', listing.trackId)).rejects.toMatchObject({ status: 404 })
  await expect(filtered.vote('222', listing.trackId, listing.revision, 1)).rejects.toMatchObject({ status: 404 })
  await expect(filtered.download('333', listing.trackId)).resolves.toHaveProperty('content', content)
  await expect(filtered.report('333', listing.trackId, { kind: 'track', reason: 'spam', revision: 'd'.repeat(64) }, 30)).rejects.toMatchObject({ status: 409 })
  await filtered.report('333', listing.trackId, { kind: 'track', reason: 'spam', revision: listing.revision }, 30)
  expect(report).toHaveBeenCalledWith('333', listing.trackId, creatorSafetyKey('111'), { kind: 'track', reason: 'spam', revision: listing.revision }, 30)
  suspended.add(creatorSafetyKey('111'))
  await expect(filtered.list('333')).resolves.toEqual({ items: [] })
  await expect(filtered.publish('111', 'local-1', content, 20, 'Trusted Name')).rejects.toMatchObject({ status: 403 })
  suspended.clear()
  const row = requireFixture(rows.get(listing.trackId))
  rows.set(listing.trackId, { ...row, moderated: true })
  await expect(filtered.download('333', listing.trackId)).rejects.toMatchObject({ status: 404 })
})

it('checks eligible creators once per catalog page and reads votes only for visible tracks from other creators', async () => {
  const { store } = fixture()
  const catalog = [['first', 'creator-a'], ['second', 'creator-b'], ['third', 'creator-a'],
    ['blocked', 'blocked-creator'], ['moderated', 'moderated-creator'], ['owned', 'viewer']] as const
  const rows = catalog.map(([localTrackId, userId]): PublicTrackRow => ({
    id: 'published', trackId: publicTrackId(userId, localTrackId), userId, localTrackId, kind: 'public-track',
    revision: digest(content), name: localTrackId, author: userId, authorVerified: false, publishedAt: 1,
    ...(localTrackId === 'moderated' ? { moderated: true } : {}), payload: encodeContent(content, 6_000_000),
  }))
  const blocked = vi.fn(async () => [{ key: creatorSafetyKey('blocked-creator'), name: 'Blocked creator' }])
  const suspended = vi.fn()
  const suspendedAmong = vi.fn(async () => new Set([creatorSafetyKey('creator-b')]))
  const readVote = vi.fn(async (): Promise<1> => 1)
  const marketplace = new TrackMarketplace({ ...store, readVote, list: async () => ({ rows, cursor: 'next' }) }, undefined,
    { blocked, suspended, suspendedAmong, setBlock: vi.fn(), report: vi.fn() })

  const page = await marketplace.list('viewer')
  expect(blocked).toHaveBeenCalledExactlyOnceWith('viewer')
  expect(suspendedAmong).toHaveBeenCalledExactlyOnceWith(['creator-a', 'creator-b', 'viewer'].map(creatorSafetyKey))
  expect(suspended).not.toHaveBeenCalled()
  expect(readVote).toHaveBeenCalledTimes(2)
  expect(readVote).toHaveBeenNthCalledWith(1, 'viewer', rows[0])
  expect(readVote).toHaveBeenNthCalledWith(2, 'viewer', rows[2])
  expect(page.cursor).toBe('next')
  expect(page.items.map(({ name, myVote }) => [name, myVote])).toEqual([['first', 1], ['third', 1], ['owned', 0]])
})
