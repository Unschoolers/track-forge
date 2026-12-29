import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('retains consistent system indexes and explicitly includes only the partition key', () => {
  const policy: unknown = JSON.parse(readFileSync(new URL('../../../../docs/analytics-indexing-policy.json', import.meta.url), 'utf8'))
  expect(policy).toEqual({
    indexingMode: 'consistent',
    automatic: true,
    includedPaths: [{ path: '/projection/?' }],
    excludedPaths: [{ path: '/*' }],
  })
})
