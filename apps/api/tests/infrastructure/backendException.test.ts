import { expect, it, vi } from 'vitest'
import type { InvocationContext } from '@azure/functions'
import { backendExceptionDetails, backendExceptionRecord, decodeBackendExceptionEvidence, logBackendException } from '../../src/infrastructure/backendException.js'

it('captures recognized messages, relative application frames and Cosmos metadata', () => {
  const error = Object.assign(new TypeError('page.resources is not iterable'), { code: 400, substatus: 1004 })
  error.stack = 'TypeError: page.resources is not iterable\n    at query (/private/dist/apps/api/src/moderation/publicContentSafety.js:44:7)\n    at start (file:///private/dist/apps/api/src/admin/adminReviewRoutes.js:12:3)'
  expect(backendExceptionDetails(error)).toMatchObject({
    errorType: 'TypeError', status: 400, substatus: 1004, message: 'page.resources is not iterable',
    source: 'apps/api/src/moderation/publicContentSafety.js:44:7',
    stack: ['apps/api/src/moderation/publicContentSafety.js:44:7', 'apps/api/src/admin/adminReviewRoutes.js:12:3'],
  })
})

it('never emits unrecognized raw messages, stack headers, paths, function names or non-Error values', () => {
  const secret = 'Bearer fake-token-123 player@example.test'
  const error = new Error(`${secret}\n    at fake (/tmp/apps/api/src/fake.js:1:2)`)
  error.stack = `Error: ${error.message}\n    at ${secret} (/private/apps/api/src/admin/adminReviewRoutes.js:5:6)\n    at unrelated (/home/private/credentials.js:1:2)`
  const context = { error: vi.fn() } as unknown as InvocationContext
  logBackendException(context, 'Admin moderation operation failed', error)
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Admin moderation operation failed', expect.stringMatching(/^TF_BACKEND_EXCEPTION_V1 .*apps\/api\/src\/admin\/adminReviewRoutes\.js:5:6/))
  const payload = JSON.stringify(vi.mocked(context.error).mock.calls)
  for (const text of [secret, '/private/', 'fake.js', 'credentials.js']) expect(payload).not.toContain(text)
  expect(JSON.stringify(backendExceptionDetails({ message: secret, data: secret }))).not.toContain(secret)
})

it('keeps safe wrapped causes and bounds stack and cause depth', () => {
  const root = new TypeError('Cannot read properties of undefined (reading \'length\')')
  const wrapper = new Error('secret wrapper', { cause: root })
  root.cause = wrapper
  root.stack = `TypeError: ${root.message}\n${Array.from({ length: 30 }, () => '    at fn (/srv/dist/apps/api/src/progression/driverRaceRoutes.js:5:6)').join('\n')}`
  const details = backendExceptionDetails(wrapper)
  expect(details.causes).toHaveLength(1)
  expect(details.causes?.[0]).toMatchObject({ errorType: 'TypeError', message: root.message })
  expect(details.causes?.[0]?.stack).toHaveLength(12)
  expect(JSON.stringify(details)).not.toContain('secret wrapper')
})

it('rejects oversized, malformed and unrecognized telemetry payloads', () => {
  expect(decodeBackendExceptionEvidence('x'.repeat(3001))).toBeUndefined()
  expect(decodeBackendExceptionEvidence('not json')).toBeUndefined()
  expect(decodeBackendExceptionEvidence(JSON.stringify({ message: 'private data', stack: ['https://private.example/a.js:1:2'] })))
    .toMatchObject({ message: 'Unrecognized exception message omitted.', stack: [] })
})

it('returns bounded diagnostic records and preserves only validated build metadata', () => {
  const commit = 'ab'.repeat(20)
  const input = { errorType: 'TypeError', message: 'page.resources is not iterable',
    stack: ['apps/api/src/moderation/publicContentSafety.js:44:7'], commit }
  const decoded = decodeBackendExceptionEvidence(JSON.stringify(input))
  expect(decoded?.commit).toBe(commit)
  expect(decoded?.fingerprint).toMatch(/^[0-9a-f]{64}$/)
  expect(decodeBackendExceptionEvidence(JSON.stringify({ ...input, commit: 'private data' }))?.commit).toBeUndefined()
  const details = backendExceptionDetails(new Error('private data'))
  const record = backendExceptionRecord(details)
  expect(record.length).toBeLessThanOrEqual(3024)
  expect(record).not.toContain('private data')
})
