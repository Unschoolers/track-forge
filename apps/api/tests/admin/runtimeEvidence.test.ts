import { expect, it } from 'vitest'
import { decodeRuntimeEvidence, runtimeEvidenceQuery } from '../../src/admin/operations/runtimeEvidence.js'
import { incidentScope } from '../../src/admin/operations/incidentQuery.js'
import { recordTimer } from '../../src/infrastructure/httpRouteRegistry.js'

const time = '2026-12-15T20:00:00Z'
const operation = 'ab'.repeat(16)
const diagnostic = JSON.stringify({ errorType: 'TypeError', message: 'page.resources is not iterable',
  stack: ['apps/api/src/moderation/publicContentSafety.js:44:7'], commit: 'ab'.repeat(20) })

it('selects runtime exceptions independently of ordinary failed HTTP counts', () => {
  recordTimer('trackForgeTestTimer')
  const query = runtimeEvidenceQuery(incidentScope('24h', Date.parse(time)))
  expect(query).toContain('let platformErrors = exceptions')
  expect(query).toContain('trackForgeTestTimer')
  expect(query).toContain('code between (200 .. 299)')
  expect(query).toContain('join kind=leftouter http on OperationId, requestId')
  expect(query).not.toContain('outerMessage')
  // Kusto reserves the unquoted type name time. Keep timestamp through both union branches.
  expect(query).not.toMatch(/\btime\b/)
  expect(query).toContain('project timestamp, category, route, timer, code, operationId, samples, diagnostic, hostType')
  expect(query).toContain('order by timestamp desc')
  expect(query).toContain('take 31')
})

it('returns sanitized evidence and never exposes arbitrary routes, timer names or host types', () => {
  recordTimer('trackForgeTestTimer')
  const result = decodeRuntimeEvidence([
    [time, 'timer', '', 'trackForgeTestTimer', null, operation, 1, diagnostic, ''],
    [time, 'successful-http', '/api/trackforge/admin/review', '', 200, operation, 2, diagnostic, ''],
    [time, 'platform', '', '', null, operation, 1, '', 'System.InvalidOperationException'],
    [time, 'unmatched', 'private route', 'private timer', null, 'private operation', 1, '', 'private host'],
  ])
  expect(result.rows[0]).toMatchObject({ category: 'timer', operation: 'trackForgeTestTimer', exception: { commit: 'ab'.repeat(20) } })
  expect(result.rows[1]).toMatchObject({ category: 'successful-http', httpStatus: 200, operation: 'Admin moderation' })
  expect(result.rows[2]).toMatchObject({ hostType: 'System.InvalidOperationException' })
  expect(JSON.stringify(result)).not.toContain('private')
  expect(() => decodeRuntimeEvidence(Array.from({ length: 32 }, () => []))).toThrow()
})
