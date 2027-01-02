import { testContext, testRequest } from '../httpScenario.js'
import type { HttpRequest } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminRacerPersonalityHandler, racerPersonalityHandler } from '../../src/admin/racerPersonalityRoutes.js'
import { HttpError } from '../../src/http/http.js'

type Row = { id: string; userId: string; kind: string; revision: number; personality: unknown; ttl: number; _etag: string }
type Write = Omit<Row, '_etag'>
type HistoryWrite = { userId: string; action: string }

const db = vi.hoisted(() => ({ rows: new Map<string, Row>(), reads: 0, writes: 0, history: [] as HistoryWrite[] }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: (_config: unknown, name: string) => {
  expect(name).toBe('inbox')
  return {
    item: (id: string, partition: string) => {
      expect(partition).toBe('admin-racer-personality-v1')
      return {
        read: async () => {
          db.reads++
          const row = db.rows.get(id)
          if (!row) throw { code: 404 }
          return { resource: structuredClone(row) }
        },
        replace: async (row: Write, options: { accessCondition: { type: string; condition: string } }) => {
          db.writes++
          expect(options.accessCondition.type).toBe('IfMatch')
          if (db.rows.get(id)?._etag !== options.accessCondition.condition) throw { code: 412 }
          db.rows.set(id, { ...row, _etag: `revision-${row.revision}` })
        },
      }
    },
    items: { create: async (row: Write | HistoryWrite) => {
      if ('action' in row) { db.history.push(row); return }
      db.writes++
      if (db.rows.has(row.id)) throw { code: 409 }
      db.rows.set(row.id, { ...row, _etag: `revision-${row.revision}` })
    } },
  }
} }))

const context = testContext()
const gameOrigin = 'https://game.example'
const id = 'blue-cup-racer'
const otherId = 'f'.repeat(32)
const personality = { voice: 'bold', topic: 'racing' }
const update = { expectedRevision: 0, personality }

function request(method: string, id: string, origin: string, payload: unknown = update): HttpRequest {
  return testRequest(method, { params: { id }, headers: { origin }, json: payload })
}

function publish(payload: unknown = update, racer = id) {
  return adminRacerPersonalityHandler(request('POST', racer, ADMIN_ORIGIN, payload), context)
}

function read(racer = id) {
  return racerPersonalityHandler(request('GET', racer, gameOrigin), context)
}

beforeEach(() => {
  db.rows.clear()
  db.reads = 0
  db.writes = 0
  db.history.length = 0
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', gameOrigin)
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

it('enforces the owner session and exact admin origin before any access', async () => {
  const foreign = request('GET', id, gameOrigin)
  expect((await adminRacerPersonalityHandler(foreign, context)).status).toBe(403)
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValue(new HttpError(403, 'Administrator access required.'))
  const adminGet = request('GET', id, ADMIN_ORIGIN)
  expect((await adminRacerPersonalityHandler(adminGet, context)).status).toBe(403)
  expect((await publish()).status).toBe(403)
  expect((await adminRacerPersonalityHandler(request('OPTIONS', id, ADMIN_ORIGIN), context)).status).toBe(204)
  expect(authorizeModerator).toHaveBeenCalledTimes(2)
  expect(db.reads).toBe(0)
  expect(db.writes).toBe(0)
})

it('publishes and clears live settings independently for each stable racer ID', async () => {
  expect((await read()).jsonBody).toEqual({ id, revision: 0, personality: null })
  const saved = await publish()
  expect(saved).toMatchObject({ status: 200, headers: { 'Cache-Control': 'no-store' }, jsonBody: { id, revision: 1, personality } })
  expect(db.rows.get(id)).toMatchObject({ kind: 'racer-personality', ttl: -1 })
  await publish({ expectedRevision: 0, personality: { voice: 'sunny', topic: 'garage' } }, otherId)
  const publicResponse = await read()
  expect(publicResponse.jsonBody).toEqual(saved.jsonBody)
  expect(publicResponse.headers).toMatchObject({ 'Cache-Control': 'public, max-age=30', Vary: 'Origin', 'Access-Control-Allow-Origin': gameOrigin })

  expect((await publish({ expectedRevision: 1, personality: null })).jsonBody).toEqual({ id, revision: 2, personality: null })
  expect((await adminRacerPersonalityHandler(request('GET', id, ADMIN_ORIGIN), context)).jsonBody)
    .toEqual({ id, revision: 2, personality: null })
  expect((await read()).jsonBody).toEqual({ id, revision: 2, personality: null })
  expect((await read(otherId)).jsonBody).toEqual({ id: otherId, revision: 1, personality: { voice: 'sunny', topic: 'garage' } })
  expect(authorizeModerator).toHaveBeenCalledTimes(4)
})

it('rejects invalid IDs and updates before reading Cosmos', async () => {
  for (const invalid of ['', 'UPPER', '..', 'blue/cup', 'blue--cup', '-blue', 'r'.repeat(49)]) {
    expect((await read(invalid)).status).toBe(400)
    expect((await publish(update, invalid)).status).toBe(400)
  }
  for (const invalid of [
    {}, { ...update, id }, { ...update, expectedRevision: -1 }, { ...update, expectedRevision: 0.5 },
    { ...update, expectedRevision: Number.MAX_SAFE_INTEGER + 1 }, { ...update, expectedRevision: '0' },
    { ...update, personality: { ...personality, voice: 'custom' } },
    { ...update, personality: { ...personality, topic: 'custom' } },
    { ...update, personality: { ...personality, extra: 'text' } }, { ...update, personality: [] },
    { expectedRevision: 0, personality: { voice: 'bold' } },
  ]) expect((await publish(invalid)).status).toBe(400)
  expect(db.reads).toBe(0)
  expect(db.writes).toBe(0)
})

it('preserves the winner on concurrent creation and replacement and rejects stale revisions', async () => {
  const competingPersonality = { voice: 'mischief', topic: 'mixed' }
  const create = await Promise.all([publish(), publish({ expectedRevision: 0, personality: competingPersonality })])
  const firstRecord = create.find(result => result.status === 200)?.jsonBody
  expect(create.map(result => result.status).sort()).toEqual([200, 409])
  expect((await read()).jsonBody).toEqual(firstRecord)
  expect((await publish()).status).toBe(409)
  expect(db.writes).toBe(2)

  const replace = await Promise.all([
    publish({ expectedRevision: 1, personality: null }), publish({ expectedRevision: 1, personality: competingPersonality }),
  ])
  const secondRecord = replace.find(result => result.status === 200)?.jsonBody
  expect(replace.map(result => result.status).sort()).toEqual([200, 409])
  expect(db.writes).toBe(4)
  expect((await read()).jsonBody).toEqual(secondRecord)
  expect(db.history).toEqual(Array.from({ length: 2 }, () => expect.objectContaining({
    action: 'racer-personality-changed', userId: 'admin-action-history-v1',
  })))
})

it('keeps invalid stored data private and blocks overwrites', async () => {
  await publish()
  const row = db.rows.get(id)
  if (!row) throw new Error('Expected saved racer personality')
  db.rows.set(id, { ...row, personality: { voice: 'secret', topic: 'mixed' } })
  expect(await read()).toMatchObject({ status: 503, headers: { 'Cache-Control': 'no-store' }, jsonBody: { error: 'Racer personality unavailable.' } })
  expect((await publish({ expectedRevision: 1, personality: null })).status).toBe(503)
  expect(db.writes).toBe(1)
  expect(context.error).toHaveBeenCalledTimes(2)
})

it('limits the public route to allowed origins and reads with the cloud enabled', async () => {
  expect((await racerPersonalityHandler(request('GET', id, 'https://foreign.example'), context)).status).toBe(403)
  expect((await racerPersonalityHandler(request('POST', id, gameOrigin), context)).status).toBe(405)
  expect((await racerPersonalityHandler(request('OPTIONS', id, gameOrigin), context)).status).toBe(204)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await read()).status).toBe(503)
  expect(authorizeModerator).not.toHaveBeenCalled()
  expect(db.reads).toBe(0)
  expect(db.writes).toBe(0)
})
