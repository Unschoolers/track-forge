import { afterEach, expect, it, vi } from 'vitest'
import { FORGE_PASS } from '../../../../src/domain/progression/forgePass.js'
import { createProgress } from '../../src/progression/progress.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { replyTrackChallenge, sendTrackChallenge } from '../../src/social/trackChallengeStore.js'
import { challengeFriend } from '../../src/social/friendService.js'
import { registeredPlayerName } from '../../src/auth/playerNames.js'
import type { SocialNotificationPublisher } from '../../src/notifications/notificationEvents.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: vi.fn(async () => 'Racer') }))
vi.mock('../../src/social/friendService.js', () => ({
  challengeFriend: vi.fn(), earnedAvatar: vi.fn(), requireAcceptedFriend: vi.fn(),
}))
vi.mock('../../src/moderation/publicContentSafety.js', () => ({
  creatorSafetyKey: () => 'a'.repeat(64),
  cosmosPublicContentSafety: () => ({ blocked: async () => [], suspended: async () => false }),
}))
vi.mock('../../src/infrastructure/compressedContent.js', () => ({
  decodeContent: (value: string) => value, ensureDocumentFits: vi.fn(),
}))
vi.mock('../../src/social/trackChallengeContent.js', () => ({
  assertWinningChallengeReply: vi.fn(),
  prepareTrackChallenge: async (_sender: string, name: string, content: string) => ({
    payload: content, event: { kind: 'track-challenge', sender: name, senderKey: 'a'.repeat(64),
      trackName: 'Track', revision: digest(content), targetTime: 10 },
  }),
}))

const config = { databaseId: 'test', cosmosEndpoint: 'https://example.com/', googleClientId: 'test' }
const day = 86_400_000
const now = 1_800_000_000_000
const operationId = 'a319a927-daf7-4762-832c-abd5add1bc14'
function notificationPublisher() {
  return vi.fn<SocialNotificationPublisher>(async () => {})
}
type Row = { id: string; userId: string; kind: string; _etag?: string; [key: string]: unknown }
type Write = { operationType: string; resourceBody: Row; ifMatch?: string }

function setup() {
  const rows = new Map<string, Row>()
  let version = 0
  let failRecipient = false
  let failPatch = false
  const key = (user: string, id: string) => `${user}/${id}`
  function put(row: Row) { rows.set(key(row.userId, row.id), { ...row, _etag: String(++version) }) }
  const sourceId = digest('source')
  const id = `${String(now).padStart(13, '0')}:${digest(JSON.stringify(['track-challenge', sourceId]))}`
  put({ id: `challenge:${id}`, userId: '111', kind: 'track-challenge', owner: '222', sourceId,
    createdAt: now, expiresAt: now + INBOX_RETENTION_MS, ttl: INBOX_RETENTION_MS / 1000,
    payload: 'original', event: { kind: 'track-challenge', sender: 'Racer', senderKey: 'a'.repeat(64),
      trackName: 'Track', revision: digest('original'), targetTime: 20 } })
  const container = {
    item: (itemId: string, user: string) => ({
      read: async () => ({ resource: rows.get(key(user, itemId)) }),
      patch: async () => {
        if (failPatch) { failPatch = false; throw new Error('Acknowledgment failed') }
        const row = rows.get(key(user, itemId))
        if (!row) throw new Error('Missing receipt')
        put({ ...row, delivered: true })
      },
    }),
    items: {
      batch: async (ops: Write[], user: string) => {
        if (failRecipient && user === '222') { failRecipient = false; throw new Error('Delivery failed') }
        const conflict = ops.some(op => op.operationType === 'Create'
          ? rows.has(key(user, op.resourceBody.id)) : rows.get(key(user, op.resourceBody.id))?._etag !== op.ifMatch)
        if (!conflict) for (const op of ops) put(op.resourceBody)
        return { result: ops.map(() => ({ statusCode: conflict ? 409 : 200 })) }
      },
    },
  }
  vi.mocked(cosmosContainer).mockReturnValue(container as unknown as ReturnType<typeof cosmosContainer>)
  return { rows, id, failNextDelivery: () => { failRecipient = true }, failNextPatch: () => { failPatch = true } }
}
afterEach(() => vi.resetAllMocks())

it('publishes the committed sender and track for an original challenge, including a retry after a rename', async () => {
  setup()
  const notify = notificationPublisher()
  vi.mocked(challengeFriend).mockResolvedValue('222')
  const command = { type: 'send' as const, recipient: 'friend', content: 'course' }
  await sendTrackChallenge(config, '111', command, now, notify)
  vi.mocked(registeredPlayerName).mockResolvedValue('Renamed')
  await sendTrackChallenge(config, '111', command, now + 1000, notify)
  for (const [event] of notify.mock.calls) expect(event).toMatchObject({
    type: 'challenge.received', recipientId: '222', variables: { playerName: 'Racer', trackName: 'Track' },
  })
  expect(notify).toHaveBeenCalledTimes(2)
})

it('replays an acknowledged operation across UTC days without charging or delivering twice', async () => {
  const { rows, id } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply', reaction: 'smile' as const, operationId }
  await replyTrackChallenge(config, '111', reply, now, notify)
  await replyTrackChallenge(config, '111', reply, now + day, notify)
  expect([...rows.values()].filter(row => row.kind === 'track-challenge' && row.userId === '222')).toHaveLength(1)
  expect(rows.get('111/challenge-quota:send')?.count).toBe(1)
  expect(rows.get('222/challenge-quota:receive')?.count).toBe(1)
  expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    type: 'challenge.received', recipientId: '222', occurredAt: now, variables: { playerName: 'Racer', trackName: 'Track' },
  }))
  await expect(replyTrackChallenge(config, '111', { ...reply, content: 'different' }, now + day, notify)).rejects.toMatchObject({ status: 409 })
  await expect(replyTrackChallenge(config, '111', { ...reply, reaction: 'cry' }, now + day, notify)).rejects.toMatchObject({ status: 409 })
  await expect(replyTrackChallenge(config, '111', { ...reply, id: `${id}x` }, now + day, notify)).rejects.toMatchObject({ status: 409 })
})

it('repairs a recipient failure across midnight without a second sender charge', async () => {
  const { rows, id, failNextDelivery } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply', reaction: 'smile' as const, operationId }
  failNextDelivery()
  await expect(replyTrackChallenge(config, '111', reply, now, notify)).rejects.toThrow('Delivery failed')
  await replyTrackChallenge(config, '111', reply, now + day, notify)
  expect(rows.get('111/challenge-quota:send')?.count).toBe(1)
  expect(rows.get('222/challenge-quota:receive')?.count).toBe(1)
  expect([...rows.values()].filter(row => row.kind === 'track-challenge' && row.userId === '222')).toHaveLength(1)
})

it('retains legacy same-day deduplication without an operation ID', async () => {
  const { rows, id } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply' }
  await replyTrackChallenge(config, '111', reply, now, notify)
  await replyTrackChallenge(config, '111', reply, now + 1000, notify)
  expect([...rows.values()].filter(row => row.kind === 'track-challenge' && row.userId === '222')).toHaveLength(1)
  expect(rows.get('111/challenge-quota:send')?.count).toBe(1)
})


it('recognizes a committed delivery after an ambiguous acknowledgment and original expiry', async () => {
  const { rows, id, failNextPatch } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply', reaction: 'smile' as const, operationId }
  failNextPatch()
  await expect(replyTrackChallenge(config, '111', reply, now, notify)).rejects.toThrow('Acknowledgment failed')
  await replyTrackChallenge(config, '111', reply, now + INBOX_RETENTION_MS, notify)
  await replyTrackChallenge(config, '111', reply, now + INBOX_RETENTION_MS + day, notify)
  expect([...rows.values()].filter(row => row.kind === 'track-challenge' && row.userId === '222')).toHaveLength(1)
  expect(rows.get('222/challenge-quota:receive')?.count).toBe(1)
})

it('does not start a failed delivery after the original challenge expires', async () => {
  const { rows, id, failNextDelivery } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply', operationId }
  failNextDelivery()
  await expect(replyTrackChallenge(config, '111', reply, now, notify)).rejects.toThrow('Delivery failed')
  await expect(replyTrackChallenge(config, '111', reply, now + INBOX_RETENTION_MS, notify)).rejects.toMatchObject({ status: 410 })
  expect([...rows.values()].filter(row => row.kind === 'track-challenge' && row.userId === '222')).toHaveLength(0)
})

it('does not resume a pending operation while either account is being deleted', async () => {
  const { rows, id, failNextDelivery } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply', operationId }
  failNextDelivery()
  await expect(replyTrackChallenge(config, '111', reply, now, notify)).rejects.toThrow('Delivery failed')
  vi.mocked(requireAccountNotDeleting).mockRejectedValue(new Error('Account deleting'))
  await expect(replyTrackChallenge(config, '111', reply, now + day, notify)).rejects.toThrow('Account deleting')
  expect([...rows.values()].filter(row => row.kind === 'track-challenge' && row.userId === '222')).toHaveLength(0)
})

it('checks the sender’s saved pass before allowing seasonal reactions on a reply', async () => {
  const { rows, id } = setup()
  const notify = notificationPublisher()
  const reply = { id, content: 'reply', reaction: 'happy-santa' as const, operationId }
  await expect(replyTrackChallenge(config, '111', reply, now, notify)).rejects.toMatchObject({ status: 403 })
  rows.set('111/progress', { ...createProgress('111', now), _etag: '1', kind: 'progress',
    forgePass: { seasonId: FORGE_PASS.id, days: [], spins: [] } })
  await expect(replyTrackChallenge(config, '111', { ...reply, reaction: 'cheeky-snowman' }, now, notify)).rejects.toMatchObject({ status: 403 })
  expect(rows.get('111/challenge-quota:send')).toBeUndefined()
  await replyTrackChallenge(config, '111', reply, now, notify)
  expect(rows.get('111/challenge-quota:send')?.count).toBe(1)
})
