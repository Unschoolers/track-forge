import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { personalSyncHandler } from './personalSync.js'
import { cosmosContainer } from './cloudCosmos.js'
import { getConfig } from './config.js'
import { HttpError } from './http.js'
import { gameUser } from './auth.js'
import { digest } from './trackBackup.js'
import { encodeContent } from './compressedContent.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })
const context = { error: vi.fn(), log: vi.fn() } as unknown as InvocationContext
const request = (method: string, query: Record<string, string>, body?: unknown) => ({
  method, headers: new Headers(), query: new URLSearchParams(query), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
type Kind = 'track' | 'score' | 'ghost'
type Row = { id: string; key: string; hash: string; userId: string; kind: string; createdAt: number;
  versionId?: string; sequence?: number; schemaVersion?: number; _etag?: string; payload: ReturnType<typeof encodeContent> }
type Item = { id: string; key: string; hash: string; createdAt: number }
type Page = { items: Item[]; cursor?: string }

function fixture(kind: Kind = 'track') {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const field = { track: 'trackId', score: 'leaderboardId', ghost: 'ghostId' }[kind]
  const partition = (userId: string) => digest(JSON.stringify(['personal-sync', userId]))
  const rows = new Map<string, Row>()
  let etag = 0
  const put = (row: Row, pk: string) => { rows.set(pk + ':' + row.id, { ...structuredClone(row), _etag: String(++etag) }) }
  const create = vi.fn(async (row: Row & Record<string, unknown>) => {
    const pk = String(row[field])
    if (rows.has(pk + ':' + row.id)) throw { statusCode: 409 }
    put(row, pk)
  })
  const replace = vi.fn(async (id: string, pk: string, row: Row, options: { accessCondition: { type: string; condition: string } }) => {
    const current = rows.get(pk + ':' + id)
    if (!current || options.accessCondition.type !== 'IfMatch' || current._etag !== options.accessCondition.condition) throw { statusCode: 412 }
    put(row, pk)
  })
  const query = vi.fn((spec: { query: string; parameters: { name: string; value: string }[] }, options: { partitionKey: string }) => {
    const params = Object.fromEntries(spec.parameters.map(p => [p.name, p.value]))
    const selected = [...rows.entries()].filter(([address, row]) =>
      address.startsWith(options.partitionKey + ':') && row.kind === params['@kind'] && row.userId === params['@user'] &&
      (params['@key'] === undefined || row.key === params['@key']) &&
      (params['@after'] === undefined || row.key > params['@after']) &&
      (params['@id'] === undefined || (row.schemaVersion === 2 && row.versionId === params['@id'])))
      .map(([, row]) => structuredClone(row))
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    // Deliberately split versions of the same key across Cosmos pages.
    let offset = 0
    return { fetchAll: async () => ({ resources: selected }), hasMoreResults: () => offset < selected.length,
      fetchNext: async () => ({ resources: selected.slice(offset, ++offset), requestCharge: 1.5 }) }
  })
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { create, query },
    item: (id: string, pk: string) => ({
      read: async () => ({ resource: rows.get(pk + ':' + id) ? structuredClone(rows.get(pk + ':' + id)) : undefined }),
      replace: (row: Row, options: { accessCondition: { type: string; condition: string } }) => replace(id, pk, row, options),
    }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  const post = (key: string, content: string, baseHash?: string | null) =>
    personalSyncHandler(request('POST', { kind }, { key, content, baseHash, userId: '222' }), context)
  const get = (id: string) => personalSyncHandler(request('GET', { kind, id }), context)
  const list = (cursor?: string) => personalSyncHandler(request('GET', { kind, ...(cursor ? { cursor } : {}) }), context)
  const legacy = (key: string, content: string, createdAt: number, userId = '111') => {
    const hash = digest(content), id = digest(JSON.stringify([kind, key, hash]))
    put({ id, key, hash, userId, kind: 'personal-sync', createdAt, payload: encodeContent(content, 1_000_000) }, partition(userId))
    return { id, hash, key, createdAt }
  }
  return { rows, create, replace, query, post, get, list, legacy }
}

it('fails closed without touching identity or Cosmos', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await personalSyncHandler(request('GET', { kind: 'track' }), context)).status).toBe(503)
  expect(gameUser).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
})

it.each(['track', 'score', 'ghost'] as const)('keeps one current %s document and gives each changed save a new public version ID', async kind => {
  const f = fixture(kind)
  const content = '{"value":1}', changed = '{"value":2}'
  const first = await f.post('local', content, null)
  expect(first.status).toBe(200)
  const a = first.jsonBody as Item
  expect((await f.post('local', content, null)).jsonBody).toEqual(a)
  expect(f.create).toHaveBeenCalledOnce()
  expect(f.replace).not.toHaveBeenCalled()
  const second = await f.post('local', changed, a.hash)
  expect(second.status).toBe(200)
  const b = second.jsonBody as Item
  expect(b.id).not.toBe(a.id)
  expect(f.rows.size).toBe(1)
  expect([...f.rows.values()][0]).toMatchObject({ userId: '111', schemaVersion: 2, sequence: 2, payload: { encoding: 'gzip-base64-v1' } })
  expect(f.replace).toHaveBeenCalledOnce()
  expect((await f.list()).jsonBody).toEqual({ items: [b] })
  expect((await f.get(a.id)).status).toBe(404)
  expect((await f.get(b.id)).jsonBody).toEqual({ ...b, content: changed })
  const reverted = await f.post('local', content, b.hash)
  expect(reverted.status).toBe(200)
  expect((reverted.jsonBody as Item).id).not.toBe(a.id)
  expect(f.rows.size).toBe(1)
  vi.mocked(gameUser).mockResolvedValue('222')
  expect((await f.get(b.id)).status).toBe(404)
  expect((await f.list()).jsonBody).toEqual({ items: [] })
  expect((await f.post('local', changed)).status).toBe(200) // legacy APK
  expect(f.rows.size).toBe(2)
})

it('leaves legacy history intact, lists only the latest legacy item, then prefers the stable current row', async () => {
  const f = fixture()
  const old = f.legacy('local', '{"value":1}', 10)
  const latest = f.legacy('local', '{"value":2}', 20)
  f.legacy('local', '{"value":3}', 30, '222')
  expect((await f.list()).jsonBody).toEqual({ items: [latest] })
  expect((await f.get(old.id)).status).toBe(404)
  expect((await f.get(latest.id)).jsonBody).toEqual({ ...latest, content: '{"value":2}' })
  const saved = await f.post('local', '{"value":4}', latest.hash)
  expect(saved.status).toBe(200)
  expect((await f.list()).jsonBody).toEqual({ items: [saved.jsonBody] })
  expect((await f.get(latest.id)).status).toBe(404)
  expect(f.rows.size).toBe(4) // three historical rows plus one current; no cleanup
  expect((await f.post('local', '{"value":5}', (saved.jsonBody as Item).hash)).status).toBe(200)
  expect(f.rows.size).toBe(4)
})

it('rejects stale and conflicting saves without losing the current snapshot; identical retry remains idempotent', async () => {
  const f = fixture()
  const first = (await f.post('local', '{"value":1}', null)).jsonBody as Item
  const second = (await f.post('local', '{"value":2}', first.hash)).jsonBody as Item
  expect((await f.post('local', '{"value":3}', first.hash)).status).toBe(409)
  expect((await f.post('local', '{"value":2}', first.hash)).jsonBody).toEqual(second)
  f.replace.mockRejectedValueOnce({ statusCode: 412 })
  expect((await f.post('local', '{"value":4}', second.hash)).status).toBe(409)
  expect((await f.get(second.id)).jsonBody).toEqual({ ...second, content: '{"value":2}' })
  expect(f.rows.size).toBe(1)
})

it('returns at most 25 distinct latest keys, including when a legacy key spans Cosmos pages', async () => {
  const f = fixture('ghost')
  for (let i = 0; i < 28; i++) {
    const key = 'key-' + String(i).padStart(2, '0')
    f.legacy(key, '{"value":1}', 1)
    f.legacy(key, '{"value":2}', 2)
  }
  const first = (await f.list()).jsonBody as Page
  expect(first.items).toHaveLength(25)
  expect(first.items.every(item => item.hash === digest('{"value":2}'))).toBe(true)
  expect(first.cursor).toBe('latest:key-24')
  const second = (await f.list(first.cursor)).jsonBody as Page
  expect(second.items.map(item => item.key)).toEqual(['key-25', 'key-26', 'key-27'])
  expect(second.cursor).toBeUndefined()
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Google sign-in required.'))
  expect((await f.list()).status).toBe(401)
})

it.each(['inbox-retirement-preview', 'inbox-retirement-commit', 'inbox-retirement-history'])('rejects client migration action %s without a database write', async action => {
  const f = fixture()
  const result = await personalSyncHandler(request('POST', { kind: 'track', action }, { sourceKey: 'old' }), context)
  expect(result.status).toBe(400)
  expect(f.create).not.toHaveBeenCalled()
  expect(f.replace).not.toHaveBeenCalled()
  expect(f.query).not.toHaveBeenCalled()
})

it('refuses to overwrite a current legacy inbox challenge before archival, including old clients', async () => {
  const f = fixture()
  const legacy = JSON.stringify({ inboxChallengeOrigin: { owner: '111', id: 'message' }, creatorChallenge: { time: 5 } })
  const saved = (await f.post('legacy', legacy, null)).jsonBody as Item
  expect((await f.post('legacy', '{"inboxCourse":true}', saved.hash)).status).toBe(409)
  expect((await f.post('legacy', '{"inboxCourse":true}')).status).toBe(409)
  expect((await f.get(saved.id)).jsonBody).toEqual({ ...saved, content: legacy })
  expect(f.replace).not.toHaveBeenCalled()
})

it('uses the logical key for a current download without a Cosmos query and rejects stale or mismatched versions', async () => {
  const f = fixture()
  const a = (await f.post('local', '{"value":1}', null)).jsonBody as Item
  const b = (await f.post('local', '{"value":2}', a.hash)).jsonBody as Item
  f.query.mockClear()
  const get = (id: string, key: string) => personalSyncHandler(request('GET', { kind: 'track', id, key }), context)
  expect((await get(b.id, b.key)).jsonBody).toEqual({ ...b, content: '{"value":2}' })
  expect((await get(a.id, a.key)).status).toBe(404)
  expect(f.query).not.toHaveBeenCalled()
  expect((await get(b.id, 'other')).status).toBe(404)
  const legacy = f.legacy('legacy', '{}', 1)
  expect((await get(legacy.id, legacy.key)).jsonBody).toEqual({ ...legacy, content: '{}' })
  vi.mocked(gameUser).mockResolvedValue('222')
  expect((await get(b.id, b.key)).status).toBe(404)
})

it('allows opt-in 100-key pages while retaining the old APK limit', async () => {
  const f = fixture('ghost')
  for (let i = 0; i < 103; i++) {
    const key = 'key-' + String(i).padStart(3, '0')
    f.legacy(key, '{}', 1)
    f.legacy(key, '{"v":2}', 2)
  }
  expect(((await f.list()).jsonBody as Page).items).toHaveLength(25)
  const list = (cursor?: string) => personalSyncHandler(request('GET', { kind: 'ghost', pageSize: '100', ...(cursor ? { cursor } : {}) }), context)
  const first = (await list()).jsonBody as Page
  expect(first.items).toHaveLength(100)
  expect(first.cursor).toBe('latest:key-099')
  expect(first.items.every(item => item.hash === digest('{"v":2}'))).toBe(true)
  const second = (await list(first.cursor)).jsonBody as Page
  expect(second.items.map(item => item.key)).toEqual(['key-100', 'key-101', 'key-102'])
  expect(second.cursor).toBeUndefined()
})

it('reports aggregate listing cost and page counts without exposing keys or account identifiers', async () => {
  const f = fixture()
  f.legacy('private-track', '{}', 1)
  f.legacy('private-track', '{"v":2}', 2)
  await f.list()
  expect(context.log).toHaveBeenCalledWith('Personal sync listing metrics', {
    kind: 'track', pageSize: 25, cosmosPages: 2, retrievedRows: 2, returnedKeys: 1,
    requestCharge: 3, durationMs: expect.any(Number),
  })
  expect(JSON.stringify(vi.mocked(context.log).mock.calls)).not.toContain('private-track')
})
