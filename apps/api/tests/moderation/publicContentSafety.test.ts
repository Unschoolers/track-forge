import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { expect, it, vi } from 'vitest'
import { moderationCaseId, moderationCases, moderationLookup } from '../../src/moderation/moderationTriage.js'
import { cosmosPublicContentSafety, type Report } from '../../src/moderation/publicContentSafety.js'
import { cupRevision, readCupReviewMetadata } from '../../src/cups/cupContentSafety.js'
import { digest } from '../../src/tracks/trackBackup.js'

const mocks = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => ({ items: { query: mocks.query } }) }))

const sample = (userId: string, patch: Partial<Report> = {}): Report => ({
  id: digest(userId), userId, trackId: digest('cup-entry'), creatorKey: digest('creator'), kind: 'cup-entry',
  cupBoardId: digest('cup-board'), revision: digest('revision'), reason: 'spam', createdAt: 100,
  type: 'public-content-report', review: 'pending', ...patch,
})
const config = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'client' }

function iterator(pages: readonly (readonly Report[] | undefined)[]) {
  let pageIndex = 0
  return {
    hasMoreResults: () => pageIndex < pages.length,
    fetchNext: vi.fn(async () => ({ resources: pages[pageIndex++] })),
  }
}

it('fetches projected pending pages explicitly and groups reports across a page boundary', async () => {
  const cupEntry = sample('entry-reporter')
  const legacyCreator = sample('legacy-reporter', { kind: 'creator', cupLegacy: true, createdAt: 200 })
  const feed = iterator([undefined, [cupEntry], [], undefined, [legacyCreator], undefined])
  mocks.query.mockReturnValueOnce(feed)

  const reports = await cosmosPublicContentSafety(config).pendingAll()
  const [query] = requireFixture(mocks.query.mock.calls[0])
  const cases = moderationCases(reports, 300)

  expect(feed.fetchNext).toHaveBeenCalledTimes(6)
  expect(query.query).toContain('SELECT c.id,c.userId,c.trackId,c.creatorKey')
  expect(query.query).not.toContain('SELECT *')
  expect(cases).toHaveLength(1)
  expect(cases[0]).toMatchObject({ id: moderationCaseId(cupEntry), reporters: 2, members: [cupEntry, legacyCreator] })
})

it('queries the full content identity predicate and excludes legacy rows from shared creator cases', async () => {
  const cupEntry = sample('entry-reporter')
  const legacyCreator = sample('legacy-reporter', { kind: 'creator', cupLegacy: true })
  const contentFeed = iterator([[]])
  mocks.query.mockReturnValueOnce(contentFeed)
  await cosmosPublicContentSafety(config).pendingForCase(moderationLookup(legacyCreator))
  const [contentQuery] = requireFixture(mocks.query.mock.calls.at(-1))
  expect(contentQuery.query).toContain('(c.kind != @creatorKind OR c.cupLegacy = true)')
  expect(contentQuery.parameters).toContainEqual({ name: '@trackId', value: cupEntry.trackId })
  expect(contentQuery.parameters).toContainEqual({ name: '@revision', value: cupEntry.revision })
  expect(contentQuery.parameters).not.toContainEqual(expect.objectContaining({ name: '@kind' }))

  const creatorFeed = iterator([[]])
  mocks.query.mockReturnValueOnce(creatorFeed)
  await cosmosPublicContentSafety(config).pendingForCase({ scope: 'creator', creatorKey: cupEntry.creatorKey })
  const [creatorQuery] = requireFixture(mocks.query.mock.calls.at(-1))
  expect(creatorQuery.query).toContain('c.kind = @creatorKind AND c.creatorKey = @creatorKey')
  expect(creatorQuery.query).toContain('(NOT IS_DEFINED(c.cupLegacy) OR c.cupLegacy = false)')
})

it('continues scoped case lookup after an undefined intermediate page', async () => {
  const row = sample('case-reporter')
  const feed = iterator([undefined, [], [row], undefined])
  mocks.query.mockReturnValueOnce(feed)
  await expect(cosmosPublicContentSafety(config).pendingForCase(moderationLookup(row))).resolves.toEqual([row])
  expect(feed.fetchNext).toHaveBeenCalledTimes(4)
})

it('returns an empty moderation queue only after the iterator is exhausted', async () => {
  const feed = iterator([undefined, [], undefined])
  mocks.query.mockReturnValueOnce(feed)
  await expect(cosmosPublicContentSafety(config).pendingAll()).resolves.toEqual([])
  expect(feed.fetchNext).toHaveBeenCalledTimes(3)
})

it('propagates an actual Cosmos query failure instead of returning an empty queue', async () => {
  const feed = iterator([undefined])
  const failure = new TypeError('Synthetic query failure')
  feed.fetchNext.mockRejectedValueOnce(failure)
  mocks.query.mockReturnValueOnce(feed)
  await expect(cosmosPublicContentSafety(config).pendingAll()).rejects.toBe(failure)
})

it('reads only Cup title and revision metadata for list titles', async () => {
  const row = { id: digest('cup-entry'), kind: 'casual-cup-best', name: 'Synthetic cup row', _etag: 'synthetic-etag' }
  const query = vi.fn(() => ({ fetchAll: async () => ({ resources: [row] }) }))
  const container = { items: { query } } as never
  const metadata = await readCupReviewMetadata(container, digest('board'), row.id)
  expect(metadata).toEqual(row)
  expect(cupRevision(requireFixture(metadata))).toBe(digest(JSON.stringify(['cup-entry', row.id, row._etag])))
  expect(requireFixture(query.mock.calls[0])[0].query).toContain('SELECT TOP 1 c.id,c.kind,c.name,c._etag')
  expect(requireFixture(query.mock.calls[0])[0].query).not.toContain('ghosts')
})
