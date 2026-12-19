import { createHash, randomBytes } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { guestRecoveryStore, recoverGuest } from '../../src/auth/guestRecovery.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { readCurrentPartitionItem } from '../../src/infrastructure/partitionSessionFence.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ readCurrentPartitionItem: vi.fn() }))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionStore: vi.fn(() => ({})), issueSession: vi.fn(async (_store, userId) => ({ userId, accessToken: 'access', refreshToken: 'refresh', accessExpiresAt: 100, expiresAt: 200 })), revokeSession: vi.fn() }))

it('preserves the verifier through current-partition identity reads and conditional activation', async () => {
  const key = randomBytes(32).toString('base64url')
  const id = `guest_${createHash('sha256').update('trackforge:guest-owner:v1').update('\0').update(key).digest('hex').slice(0, 32)}`
  let row: Record<string, unknown> | undefined
  const create = vi.fn(async (value: Record<string, unknown>) => { row = { ...value, _etag: '1' } })
  const replace = vi.fn(async (value: Record<string, unknown>) => { row = { ...value, _etag: '2' } })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create }, item: () => ({ replace }) } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readCurrentPartitionItem).mockImplementation(async () => ({ resource: row } as never))
  const config = { cosmosEndpoint: 'https://example.com', databaseId: 'test', googleClientId: 'test' }
  expect((await recoverGuest(guestRecoveryStore(config), key, id, 1)).userId).toBe(id)
  expect(row).toMatchObject({ id: 'guest-identity', userId: id, kind: 'guest', state: 'active', recoveryVerifier: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(replace).toHaveBeenCalledWith(expect.objectContaining({ recoveryVerifier: row?.recoveryVerifier }), { accessCondition: { type: 'IfMatch', condition: '1' } })
})
