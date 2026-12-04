import { expect, it } from 'vitest'
import { moderationCases } from './moderationTriage.js'
import type { Report } from './publicContentSafety.js'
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
