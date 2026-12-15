import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { expect, it } from 'vitest'
import { moderationCases, moderationLookup } from '../../src/moderation/moderationTriage.js'
import type { Report } from '../../src/moderation/publicContentSafety.js'
const day = 86_400_000
const now = 10 * day
const report = (userId: string, patch: Partial<Report> = {}): Report => ({
  id: userId, userId, trackId: 'track', creatorKey: 'creator', kind: 'track', reason: 'spam',
  revision: 'revision', type: 'public-content-report', review: 'pending', createdAt: now - 1, ...patch,
})
it('counts distinct accounts over rolling 24 hours, never raw report volume', () => {
  const rows = Array.from({ length: 9 }, (_, i) => report(String(i)))
  expect(moderationCases([...rows, report('0')], now)[0]).toMatchObject({ priority: 'monitor', reporters24h: 9 })
  expect(moderationCases([...rows, report('9')], now)[0]).toMatchObject({ priority: 'review', reporters24h: 10 })
  expect(moderationCases([...rows, report('9', { createdAt: now-day-1 })], now)[0]).toMatchObject({ priority: 'monitor', reporters24h: 9 })
})
it('prioritizes serious reports, retry decisions, and overdue low-volume complaints', () => {
  expect(moderationCases([report('1', { reason: 'privacy' })], now)[0]?.priority).toBe('urgent')
  expect(moderationCases([report('1', { createdAt: now-2*day })], now)[0]?.priority).toBe('review')
  expect(moderationCases([report('1', { requestedReview: 'dismissed' })], now)[0]?.priority).toBe('review')
  expect(moderationCases([report('1', { review: 'dismissed' })], now)).toEqual([])
})
it('keeps content revisions distinct and combines explicitly reported creator identities across surfaces', () => {
  expect(moderationCases([report('1'), report('2', { revision: 'new' })], now)).toHaveLength(2)
  expect(moderationCases([report('1', { kind: 'creator' }), report('2', { kind: 'creator', cupBoardId: 'board', trackId: 'entry' })], now)).toHaveLength(1)
  expect(moderationCases([report('1', { kind: 'creator' }), report('2', { kind: 'creator', cupBoardId: 'board', cupLegacy: true })], now)).toHaveLength(2)
})
it('groups catalog and Cup creator reports, keeps urgent cases first, and gives cases stable indexed lookups', () => {
  const catalog = report('catalog', { kind: 'creator', creatorKey: 'a'.repeat(64), trackId: 'track-a' })
  const cup = report('cup', { kind: 'creator', creatorKey: 'a'.repeat(64), cupBoardId: 'weekly-board', trackId: 'entry-b', reason: 'privacy' })
  const ordinary = report('ordinary', { trackId: 'track-z', revision: 'z'.repeat(64) })
  const cases = moderationCases([ordinary, catalog, cup], now)
  expect(cases).toHaveLength(2)
  expect(cases[0]).toMatchObject({ priority: 'urgent', reporters: 2, scope: 'creator' })
  expect(moderationLookup(requireFixture(requireFixture(cases[0]).members[0]))).toEqual({ scope: 'creator', creatorKey: 'a'.repeat(64) })
  expect(cases.map(item => item.id)).toEqual(moderationCases([cup, ordinary, catalog], now).map(item => item.id))
})
it('keeps stale revisions as separate content cases and preserves requested decisions for retry triage', () => {
  const stale = report('old', { revision: 'a'.repeat(64) })
  const current = report('new', { revision: 'b'.repeat(64), requestedReview: 'dismissed' })
  expect(moderationCases([stale, current], now)).toMatchObject([
    { id: expect.any(String), priority: 'review', requested: ['dismissed'], members: [current] },
    { id: expect.any(String), priority: 'monitor', requested: [], members: [stale] },
  ])
})
