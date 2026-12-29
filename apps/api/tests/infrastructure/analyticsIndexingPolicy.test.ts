import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('retains only the analytics query and partition key paths with consistent indexing', () => {
  const policy: unknown = JSON.parse(readFileSync(new URL('../../../../docs/analytics-indexing-policy.json', import.meta.url), 'utf8'))
  expect(policy).toEqual({
    indexingMode: 'consistent',
    automatic: true,
    includedPaths: [{ path: '/id/?' }, { path: '/projection/?' }],
    excludedPaths: [{ path: '/*' }],
  })
})
