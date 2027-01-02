import type { HttpRequest, InvocationContext } from '@azure/functions'
import { testRequest } from '../httpScenario.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BUNDLED_RACERS } from '../../../../src/domain/dialogue/identity.js'
import { MEMORY_LIMIT, type DialogueMemory } from '../../../../src/domain/dialogue/memory.js'
import { deletionJobId } from '../../src/account/accountDeletionContract.js'
import { registeredGameUser } from '../../src/auth/auth.js'
import { racerDialogueMemoryHandler } from '../../src/dialogue/racerDialogueMemoryRoutes.js'
import { HttpError } from '../../src/http/http.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { observePartitionSession } from '../../src/infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { createProgress } from '../../src/progression/progress.js'
import { readProgress } from '../../src/progression/repository.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ registeredGameUser: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'client' }) }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', async original => ({
  ...await original<typeof import('../../src/infrastructure/partitionSessionFence.js')>(), observePartitionSession: vi.fn(),
}))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const origin = 'https://game.example'
const userId = '111'
const racerId = BUNDLED_RACERS.blue
const secondRacer = BUNDLED_RACERS.red
const customRacer = 'night-racer'
const now = 1_800_000_000_000

type Item = { id: string; userId: string; kind: string; entries: unknown; _etag: string }
const items = new Map<string, Item>()
let etag = 0
const key = (owner: string, racer: string) => `${owner}:racer-dialogue-memory:${racer}`

function entry(n: number, at = now + n): DialogueMemory {
  return { id: `abcdefab-1111-4000-8000-${n.toString().padStart(12, '0')}`, at, story: 'late-apex', tone: 'optimistic', voice: 'bold' }
}

function request(method: string, body?: unknown, racer = racerId, requestOrigin = origin): HttpRequest {
  return testRequest(method, { params: { id: racer }, headers: { origin: requestOrigin }, json: body })
}

function post(entries: unknown, racer = racerId) {
  return racerDialogueMemoryHandler(request('POST', { entries }, racer), context)
}

function read(racer = racerId) {
  return racerDialogueMemoryHandler(request('GET', undefined, racer), context)
}

beforeEach(() => {
  items.clear()
  etag = 0
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.mocked(registeredGameUser).mockResolvedValue(userId)
  vi.mocked(observePartitionSession).mockResolvedValue('session-token')
  vi.mocked(readProgress).mockResolvedValue(null)
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => {
    expect(name).toBe('players')
    return { item: (id: string, owner: string) => ({ read: async (options: { sessionToken: string }) => {
      expect(options.sessionToken).toBe('session-token')
      const resource = items.get(`${owner}:${id}`)
      if (!resource) throw { statusCode: 404 }
      return { resource: structuredClone(resource) }
    } }) } as unknown as ReturnType<typeof cosmosContainer>
  })
  vi.mocked(writePlayerOwnerBatch).mockImplementation(async (_config, owner, operations) => {
    expect(operations).toHaveLength(3)
    expect(operations[0]).toMatchObject({ operationType: 'Create', resourceBody: { id: deletionJobId, userId: owner } })
    expect(operations[1]).toEqual({ operationType: 'Delete', id: deletionJobId })
    const op = operations[2]
    if (op?.operationType !== 'Create' && op?.operationType !== 'Replace') throw new Error('Expected a memory write.')
    const document = op.resourceBody
    if (typeof document.id !== 'string') throw new Error('Expected a memory item ID.')
    const address = `${owner}:${document.id}`
    const current = items.get(address)
    if (op.operationType === 'Create' ? current : current?._etag !== op.ifMatch) return false
    expect(document).toMatchObject({ userId: owner, kind: 'racer-dialogue-memory', ttl: -1 })
    items.set(address, { id: document.id, userId: owner, kind: 'racer-dialogue-memory', entries: document.entries, _etag: `etag-${++etag}` })
    return true
  })
})

afterEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('authenticates registered owners before storage and scopes history by account and racer', async () => {
  vi.mocked(registeredGameUser).mockRejectedValueOnce(new HttpError(401, 'Sign in.')).mockRejectedValueOnce(new HttpError(403, 'Registered account required.'))
  expect((await read()).status).toBe(401)
  expect((await post([entry(1)])).status).toBe(403)
  expect(cosmosContainer).not.toHaveBeenCalled()

  expect(await post([entry(1)])).toMatchObject({ status: 200, jsonBody: { entries: [entry(1)] }, headers: { 'Cache-Control': 'no-store' } })
  expect((await read()).jsonBody).toEqual({ entries: [entry(1)] })
  expect((await read(secondRacer)).jsonBody).toEqual({ entries: [] })
  vi.mocked(registeredGameUser).mockResolvedValue('222')
  expect((await read()).jsonBody).toEqual({ entries: [] })
  expect(readProgress).not.toHaveBeenCalled()
})

it('accepts a fixed personalized story ID, but never persists a player summary', async () => {
  const memory = { ...entry(1), story: 'player-cup-first' }
  expect((await post([memory])).jsonBody).toEqual({ entries: [memory] })
  expect((await post([{ ...memory, memory: '## Past\n- Private summary.' }])).status).toBe(400)
  expect((await read()).jsonBody).toEqual({ entries: [memory] })
})

it('checks a non-bundled racer against the owner’s revealed rewards on first write only', async () => {
  expect((await read(customRacer)).jsonBody).toEqual({ entries: [] })
  expect(readProgress).not.toHaveBeenCalled()
  expect((await post([entry(1)], customRacer)).status).toBe(403)
  const base = createProgress(userId, now)
  const award = { week: 70, car: 'blue', rank: 1, entrants: 100, revealed: false,
    racerReward: { id: customRacer, revision: 'a'.repeat(64), label: 'Night racer', avatar: { id: 'night-avatar', revision: 'b'.repeat(64) } } } as const
  vi.mocked(readProgress).mockResolvedValue({ ...base, racerCards: [award] })
  expect((await post([entry(1)], customRacer)).status).toBe(403)
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
  vi.mocked(readProgress).mockResolvedValue({ ...base, racerCards: [{ ...award, revealed: true }] })
  expect((await post([entry(1)], customRacer)).status).toBe(200)
  expect((await post([entry(2)], customRacer)).jsonBody).toEqual({ entries: [entry(1), entry(2)] })
  expect(readProgress).toHaveBeenCalledTimes(3)
})

it('merges independently saved entries, keeps the latest 50, and preserves an existing UUID on replay', async () => {
  const old = Array.from({ length: MEMORY_LIMIT }, (_, index) => entry(index))
  await post(old)
  const next = entry(MEMORY_LIMIT, now + MEMORY_LIMIT)
  const tie = entry(MEMORY_LIMIT + 1, next.at)
  const duplicate = { ...old[MEMORY_LIMIT - 1], tone: 'angry' }
  const expected = [...old.slice(2), next, tie]
  expect((await post([tie, duplicate, next])).jsonBody).toEqual({ entries: expected })
  expect((await post([tie, next])).jsonBody).toEqual({ entries: expected })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(2)
})

it('re-reads a concurrent winner and retries against its ETag', async () => {
  await post([entry(1)])
  vi.mocked(writePlayerOwnerBatch).mockImplementationOnce(async () => {
    const row = items.get(key(userId, racerId))
    if (!row) throw new Error('Expected an existing history item.')
    items.set(key(userId, racerId), { ...row, entries: [entry(1), entry(2)], _etag: 'winner' })
    return false
  })
  expect((await post([entry(3)])).jsonBody).toEqual({ entries: [entry(1), entry(2), entry(3)] })
  expect(vi.mocked(writePlayerOwnerBatch).mock.calls.at(-1)?.[2].at(-1)).toMatchObject({ operationType: 'Replace', ifMatch: 'winner' })
})

it('fails closed if a deletion marker wins after admission', async () => {
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  vi.mocked(observePartitionSession).mockResolvedValueOnce('session-token').mockResolvedValue(undefined)
  expect((await post([entry(1)])).status).toBe(410)
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
  expect(observePartitionSession).toHaveBeenLastCalledWith(expect.anything(), 'userId', userId, deletionJobId)
  expect((await read()).status).toBe(410)
  expect(items.size).toBe(0)
})

it('returns a conflict after bounded contention', async () => {
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(false)
  expect((await post([entry(1)])).status).toBe(409)
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(4)
  expect(items.size).toBe(0)
})

it('throttles excess sync requests by account', async () => {
  const attempts = 120
  vi.mocked(registeredGameUser).mockResolvedValue('333')
  const results = await Promise.all(Array.from({ length: attempts }, () => read()))
  expect(results.every(result => result.status === 200)).toBe(true)
  expect((await read()).status).toBe(429)
  expect(cosmosContainer).toHaveBeenCalledTimes(attempts)
  vi.mocked(registeredGameUser).mockResolvedValue(userId)
  expect((await read()).status).toBe(200)
})

it('rejects malformed payloads, out-of-catalog stories, and future timestamps before reads', async () => {
  for (const invalid of [
    [{ ...entry(1), story: 'custom-text' }], [{ ...entry(1), text: 'hello' }], [entry(1, now + 5 * 60_000 + 1)],
    [{ ...entry(1), id: 'wrong' }], Array.from({ length: MEMORY_LIMIT + 1 }, (_, index) => entry(index)),
  ]) expect((await post(invalid)).status).toBe(400)
  expect((await post([entry(1)], 'a/b')).status).toBe(400)
  const foreignOwner = request('POST', { entries: [entry(1)], userId: '222' })
  expect((await racerDialogueMemoryHandler(foreignOwner, context)).status).toBe(400)
  const foreignOrigin = request('GET', undefined, racerId, 'https://foreign.example')
  expect((await racerDialogueMemoryHandler(foreignOrigin, context)).status).toBe(403)
  expect(cosmosContainer).not.toHaveBeenCalled()
})
