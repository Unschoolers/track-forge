import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { authorityReadOptions } from '../../src/infrastructure/cosmosAuthority.js'
import { cosmosAccountTopology, cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn(), cosmosAccountTopology: vi.fn() }))
const config = {} as ApiConfig
const batch = vi.fn()
const upsert = vi.fn()
const token = '0:-1#42'

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosAccountTopology).mockResolvedValue({ consistency: 'Session', singleRegion: true })
  batch.mockResolvedValue({ result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': token } })
  upsert.mockResolvedValue({ headers: { 'x-ms-session-token': token } })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { batch, upsert } } as unknown as ReturnType<typeof cosmosContainer>)
})

it('writes and removes a unique owner marker in the same atomic partition transaction', async () => {
  expect(await authorityReadOptions(config, 'players', '111')).toEqual({ consistencyLevel: 'Session', sessionToken: token })
  expect(batch).toHaveBeenCalledWith([
    { operationType: 'Create', resourceBody: { id: expect.stringMatching(/^partition-read-fence-v1:/), userId: '111', kind: 'partition-read-fence-v1' } },
    { operationType: 'Delete', id: expect.stringMatching(/^partition-read-fence-v1:/) },
  ], '111')
  const operations = batch.mock.calls[0]?.[0] as [{ resourceBody: { id: string } }, { id: string }]
  expect(operations[0].resourceBody.id).toBe(operations[1].id)
  expect(upsert).not.toHaveBeenCalled()
})

it('does not accept rolled back owner transactions or absent tokens', async () => {
  batch.mockResolvedValueOnce({ result: [{ statusCode: 424 }, { statusCode: 409 }], headers: { 'x-ms-session-token': token } })
  await expect(authorityReadOptions(config, 'players', '111')).rejects.toThrow('Owner partition watermark transaction failed.')
  batch.mockResolvedValueOnce({ result: [{ statusCode: 201 }, { statusCode: 204 }], headers: {} })
  await expect(authorityReadOptions(config, 'players', '111')).rejects.toThrow('Missing authoritative partition session watermark.')
})

it('never reuses a token from a different board or container', async () => {
  upsert.mockResolvedValueOnce({ headers: { 'x-ms-session-token': 'board-token' } })
    .mockResolvedValueOnce({ headers: { 'x-ms-session-token': 'gate-token' } })
  expect(await authorityReadOptions(config, 'records', 'board')).toMatchObject({ sessionToken: 'board-token' })
  expect(await authorityReadOptions(config, 'inbox', 'gate')).toMatchObject({ sessionToken: 'gate-token' })
  expect(upsert).toHaveBeenNthCalledWith(1, expect.objectContaining({ leaderboardId: 'board' }))
  expect(upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({ userId: 'gate' }))
})

it('keeps Strong reads free of watermark mutations and refuses unsupported accounts', async () => {
  vi.mocked(cosmosAccountTopology).mockResolvedValueOnce({ consistency: 'Strong', singleRegion: false })
  expect(await authorityReadOptions(config, 'players', '111')).toEqual({ consistencyLevel: 'Strong' })
  vi.mocked(cosmosAccountTopology).mockResolvedValueOnce({ consistency: 'Session', singleRegion: false })
  await expect(authorityReadOptions(config, 'players', '111')).rejects.toMatchObject({ status: 409 })
  expect(batch).not.toHaveBeenCalled()
  expect(upsert).not.toHaveBeenCalled()
})
