import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import { trackChallengeHandler } from '../../src/social/trackChallengeRoutes.js'
import { registeredGameUser } from '../../src/auth/auth.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { replyTrackChallenge, sendTrackChallenge } from '../../src/social/trackChallengeStore.js'
import { socialNotificationPublisher, type SocialNotificationPublisher } from '../../src/notifications/notificationEvents.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ registeredGameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/notifications/notificationEvents.js', () => ({ socialNotificationPublisher: vi.fn() }))
vi.mock('../../src/social/trackChallengeStore.js', () => ({
  blockChallengeSender: vi.fn(), downloadTrackChallenge: vi.fn(), reportChallengeSender: vi.fn(),
  replyTrackChallenge: vi.fn(), sendTrackChallenge: vi.fn(),
}))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'test', googleClientId: 'test' }
const context = {} as InvocationContext
const notify = vi.fn<SocialNotificationPublisher>(async () => {})
function request(body: Record<string, unknown>, messageId: string | undefined = 'message-id'): HttpRequest {
  return { method: 'POST', headers: new Headers(), params: { messageId },
    text: async () => JSON.stringify(body) } as unknown as HttpRequest
}
function setup() {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  vi.mocked(socialNotificationPublisher).mockReturnValue(notify)
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('accepts a reply without accepting client-supplied previous target metadata', async () => {
  setup()
  const body = { action: 'reply', content: 'signed reply', policyVersion: COMMUNITY_POLICY_VERSION }
  expect((await trackChallengeHandler(request({ ...body, previousTargetTime: 100 }), context)).status).toBe(400)
  expect((await trackChallengeHandler(request({ ...body, reaction: 'smile', previousTargetTime: 100 }), context)).status).toBe(400)
  expect(replyTrackChallenge).not.toHaveBeenCalled()
  expect((await trackChallengeHandler(request({ ...body, reaction: 'smile' }), context)).status).toBe(200)
  expect(replyTrackChallenge).toHaveBeenCalledExactlyOnceWith(config, '123',
    { type: 'reply', id: 'message-id', content: 'signed reply', reaction: 'smile' }, expect.any(Number), notify)
  expect(socialNotificationPublisher).toHaveBeenCalledExactlyOnceWith(config, context)
})

it('accepts a stable UUID for replies and rejects malformed operation identities', async () => {
  setup()
  const body = { action: 'reply', content: 'signed reply', policyVersion: COMMUNITY_POLICY_VERSION, reaction: 'smile' }
  const operationId = 'a319a927-daf7-4762-832c-abd5add1bc14'
  expect((await trackChallengeHandler(request({ ...body, operationId }), context)).status).toBe(200)
  expect(replyTrackChallenge).toHaveBeenCalledWith(config, '123',
    { type: 'reply', id: 'message-id', content: 'signed reply', reaction: 'smile', operationId }, expect.any(Number), notify)
  expect((await trackChallengeHandler(request({ ...body, operationId: 'invalid' }), context)).status).toBe(400)
  expect((await trackChallengeHandler(request({ ...body, operationId, extra: true }), context)).status).toBe(400)
})

it('injects the invocation-aware publisher into new challenge sends', async () => {
  setup()
  const body = { recipient: '222', content: 'signed challenge', policyVersion: COMMUNITY_POLICY_VERSION }

  expect((await trackChallengeHandler(request(body, ''), context)).status).toBe(200)

  expect(socialNotificationPublisher).toHaveBeenCalledExactlyOnceWith(config, context)
  expect(sendTrackChallenge).toHaveBeenCalledExactlyOnceWith(config, '123', {
    type: 'send', recipient: '222', content: 'signed challenge',
  }, expect.any(Number), notify)
})
