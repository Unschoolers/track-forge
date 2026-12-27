import { InvocationContext } from '@azure/functions'
import { afterEach, expect, it, vi } from 'vitest'
import { BACKEND_EXCEPTION_MARKER, decodeBackendExceptionEvidence } from '../../src/infrastructure/backendException.js'
import { socialNotificationPublisher } from '../../src/notifications/notificationEvents.js'
import { createNotificationJob, readNotificationJob, readPushRule } from '../../src/notifications/notificationStore.js'
import { defaultPushRule } from '../../src/notifications/notificationModel.js'

vi.mock('../../src/notifications/notificationStore.js', () => ({
  readNotificationJob: vi.fn(), readPushRule: vi.fn(), createNotificationJob: vi.fn(),
}))
const config = { cosmosEndpoint: 'https://cosmos.example/', databaseId: 'trackforge-prod', googleClientId: 'client' }
afterEach(() => { vi.restoreAllMocks() })

it.each(['challenge.received', 'friend_request.received'] as const)('keeps a committed %s successful and reports only safe enqueue evidence', async type => {
  const context = new InvocationContext()
  const log = vi.spyOn(context, 'error').mockImplementation(() => undefined)
  const notify = socialNotificationPublisher(config, context)
  vi.mocked(readNotificationJob).mockResolvedValueOnce(undefined)
  vi.mocked(readPushRule).mockResolvedValueOnce(defaultPushRule(type))
  vi.mocked(createNotificationJob).mockRejectedValueOnce(Object.assign(new Error('secret connection details'), { code: 429 }))
  const event = { id: 'private-id', recipientId: 'private-recipient', occurredAt: Date.now(), variables: type === 'challenge.received' ? { playerName: 'Racer', trackName: 'Track' } : {}, type }
  await expect(notify(event)).resolves.toBeUndefined()
  expect(log).toHaveBeenCalledOnce()
  const record = log.mock.calls[0]?.join(' ') ?? ''
  expect(record).toContain(BACKEND_EXCEPTION_MARKER)
  const decoded = decodeBackendExceptionEvidence(record.split(BACKEND_EXCEPTION_MARKER)[1])
  expect(decoded?.message).toBe(type === 'challenge.received' ? 'Challenge notification enqueue failed.' : 'Friend notification enqueue failed.')
  expect(decoded?.causes?.[0]?.status).toBe(429)
  expect(record).not.toMatch(/private-id|private-recipient|secret connection details/)
})
