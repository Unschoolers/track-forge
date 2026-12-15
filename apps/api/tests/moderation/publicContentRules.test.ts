import { expect, it } from 'vitest'
import { creatorSafetyKey, reportSubmission } from '../../src/moderation/publicContentSafety.js'
import { assertCommunityPolicy } from '../../src/marketplace/trackMarketplaceRoutes.js'

it('requires affirmative acceptance of the exact current publisher policy', () => {
  expect(() => assertCommunityPolicy(undefined)).toThrow(/community rules/i)
  expect(() => assertCommunityPolicy('v0')).toThrow(/community rules/i)
  expect(() => assertCommunityPolicy('2026-12-03')).not.toThrow()
})
it('only accepts a structured report and never trusts a caller-supplied identity', () => {
  const revision = 'a'.repeat(64)
  expect(reportSubmission({ kind: 'track', reason: 'harassment', revision })).toEqual({ kind: 'track', reason: 'harassment', revision })
  expect(() => reportSubmission({ kind: 'creator', reason: 'spam', revision, userId: 'another user' })).toThrow()
  expect(() => reportSubmission({ kind: 'track', reason: 'made-up-reason', revision })).toThrow()
  expect(creatorSafetyKey('123')).not.toBe('123')
  expect(creatorSafetyKey('123')).not.toBe(creatorSafetyKey('456'))
})
