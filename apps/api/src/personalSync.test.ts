import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { personalSyncHandler } from './personalSync.js'
import { cosmosContainer } from './cloudCosmos.js'
import { getConfig } from './config.js'
import { HttpError } from './http.js'
import { gameUser } from './auth.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, query: Record<string, string>, body?: unknown) => ({
  method, headers: new Headers(), query: new URLSearchParams(query), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest

it('fails closed without touching identity or Cosmos', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await personalSyncHandler(request('GET', { kind: 'track' }), context)).status).toBe(404)
  expect(gameUser).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
})

it('stores immutable compressed private snapshots, deduplicates retries and denies other accounts', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const rows = new Map<string, Record<string, unknown>>()
  const create = vi.fn(async (row: Record<string, unknown>) => {
    rows.set(row.trackId + ':' + row.id, structuredClone(row))
  })
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { create },
    item: (id: string, pk: string) => ({ read: async () => ({ resource: rows.get(pk + ':' + id) }) }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  const body = { key: 'local', content: '{"name":"Circuit"}', userId: '222' }
  const first = await personalSyncHandler(request('POST', { kind: 'track' }, body), context)
  expect(first.status).toBe(200)
  const id = (first.jsonBody as { id: string }).id
  expect((await personalSyncHandler(request('POST', { kind: 'track' }, body), context)).jsonBody).toEqual(first.jsonBody)
  expect(create).toHaveBeenCalledOnce()
  expect([...rows.values()][0]).toMatchObject({ userId: '111', payload: { encoding: 'gzip-base64-v1' } })
  expect((await personalSyncHandler(request('GET', { kind: 'track', id }), context)).jsonBody).toMatchObject({ content: body.content })
  vi.mocked(gameUser).mockResolvedValue('222')
  expect((await personalSyncHandler(request('GET', { kind: 'track', id }), context)).status).toBe(404)
  const second = await personalSyncHandler(request('POST', { kind: 'track' }, body), context)
  expect(second.status).toBe(200)
  expect([...rows.values()].map(row => row.userId)).toEqual(['111', '222'])
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Google sign-in required.'))
  expect((await personalSyncHandler(request('GET', { kind: 'ghost' }), context)).status).toBe(401)
})
