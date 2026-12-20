import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_CARD_FRAMING } from '../../../../src/domain/progression/seasonCardFraming.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminSeasonCardFramingHandler, seasonCardFramingHandler } from '../../src/admin/seasonCardFramingRoutes.js'
import { publishSeasonCardFraming, readSeasonCardFraming } from '../../src/admin/seasonCardFramingStore.js'
import { HttpError } from '../../src/http/http.js'
import { requirePublishedBackground } from '../../src/admin/cardBackgrounds.js'

type Row = { id: string; userId: string; kind: string; framing: unknown; ttl: number; _etag?: string }
const db = vi.hoisted(() => ({ row: undefined as Row | undefined, writeCount: 0, race: false, reads: 0 }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/cardBackgrounds.js', () => ({ requirePublishedBackground: vi.fn() }))
vi.mock('../../src/admin/adminIdentity.js', async original => ({
  ...(await original<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn(),
}))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: (_config: unknown, name: string) => {
  if (name !== 'inbox') throw new Error('Unexpected container')
  return {
    item: (id: string, partition: string) => ({
      read: async () => {
        db.reads++
        if (id !== 'published' || partition !== 'admin-season-card-framing-v1') throw new Error('Unexpected address')
        if (!db.row) throw { code: 404 }
        return { resource: structuredClone(db.row) }
      },
      replace: async (row: Row, options: { accessCondition: { type: string; condition: string } }) => {
        db.writeCount++
        if (db.race || db.row?._etag !== options.accessCondition.condition) throw { code: 412 }
        expect(options.accessCondition.type).toBe('IfMatch')
        db.row = { ...row, _etag: 'updated' }
      },
    }),
    items: { create: async (row: Row) => {
      db.writeCount++
      if (db.race || db.row) throw { code: 409 }
      db.row = { ...row, _etag: 'initial' }
    } },
  }
} }))

const context = { error: vi.fn() } as unknown as InvocationContext
const id = winterCardOutfit('blue', 'Common')
const other = winterCardOutfit('red', 'Legendary')
const body = { outfitId: id, framing: DEFAULT_CARD_FRAMING, expectedRevision: 0 }
function request(method: string, payload: unknown = body, origin = ADMIN_ORIGIN, scenes = false): HttpRequest {
  return { method, query: new URLSearchParams(scenes ? 'scenes=1' : ''),
    headers: new Headers({ origin }), text: async () => JSON.stringify(payload) } as HttpRequest
}
beforeEach(() => {
  db.row = undefined; db.writeCount = 0; db.reads = 0; db.race = false
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', 'https://game.example')
})
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs() })

it('requires exact admin origin and authorization before reading or writing', async () => {
  expect((await adminSeasonCardFramingHandler(request('GET', {}, 'https://evil.example'), context)).status).toBe(403)
  expect(authorizeModerator).not.toHaveBeenCalled()
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect((await adminSeasonCardFramingHandler(request('POST'), context)).status).toBe(403)
  expect(db.reads).toBe(0)
  expect(db.writeCount).toBe(0)
  expect((await adminSeasonCardFramingHandler(request('OPTIONS'), context)).status).toBe(204)
  expect(authorizeModerator).toHaveBeenCalledTimes(1)
})

it('publishes one card at a time and returns the shared document to all players', async () => {
  expect((await adminSeasonCardFramingHandler(request('GET'), context)).jsonBody).toEqual({ revision: 0, cards: {} })
  const first = await adminSeasonCardFramingHandler(request('POST'), context)
  expect(first.jsonBody).toEqual({ revision: 1, cards: { [id]: DEFAULT_CARD_FRAMING } })
  const framing = { x: 0.2, y: -0.3, scale: 1.4 }
  const second = await adminSeasonCardFramingHandler(request('POST', { outfitId: other, framing, expectedRevision: 1 }), context)
  expect(second.jsonBody).toEqual({ revision: 2, cards: { [id]: DEFAULT_CARD_FRAMING, [other]: framing } })
  const publicResponse = await seasonCardFramingHandler(request('GET', {}, 'https://game.example'), context)
  expect(publicResponse.jsonBody).toEqual(second.jsonBody)
  expect(publicResponse.headers).toMatchObject({ 'Cache-Control': 'public, max-age=30', 'Access-Control-Allow-Origin': 'https://game.example', Vary: 'Origin' })
  expect(authorizeModerator).toHaveBeenCalledTimes(3)
  expect(db.row).toMatchObject({ ttl: -1, kind: 'season-card-framing' })
})

it('shares revisions across scene and legacy requests while preserving overrides', async () => {
  const post = (payload: unknown, scenes = true) => adminSeasonCardFramingHandler(request('POST', payload, ADMIN_ORIGIN, scenes), context)
  const upload = { id: 'snow-scene', revision: 'a'.repeat(64) }
  expect((await post({ background: 'circuit', expectedRevision: 0 })).jsonBody)
    .toEqual({ revision: 1, cards: {}, background: 'circuit' })
  expect((await post({ ...body, expectedRevision: 1, background: upload })).jsonBody)
    .toEqual({ revision: 2, cards: { [id]: DEFAULT_CARD_FRAMING }, background: 'circuit', backgrounds: { [id]: upload } })
  expect(requirePublishedBackground).toHaveBeenCalledWith(upload)
  const legacy = await post({ ...body, expectedRevision: 2 }, false)
  expect(legacy.jsonBody).toEqual({ revision: 3, cards: { [id]: DEFAULT_CARD_FRAMING } })
  const publicScenes = await seasonCardFramingHandler(request('GET', {}, 'https://game.example', true), context)
  expect(publicScenes.jsonBody).toEqual({ revision: 3, cards: { [id]: DEFAULT_CARD_FRAMING },
    background: 'circuit', backgrounds: { [id]: upload } })
  expect((await post({ ...body, expectedRevision: 2, background: null })).status).toBe(409)
  expect((await post({ ...body, expectedRevision: 3, background: null })).jsonBody)
    .toEqual({ revision: 4, cards: { [id]: DEFAULT_CARD_FRAMING }, background: 'circuit', backgrounds: {} })
})

it('rejects invalid or unpublished backgrounds before modifying storage', async () => {
  const post = (payload: unknown, scenes = true) => adminSeasonCardFramingHandler(request('POST', payload, ADMIN_ORIGIN, scenes), context)
  for (const payload of [
    { background: null, expectedRevision: 0 }, { background: 'unknown', expectedRevision: 0 },
    { ...body, background: { id: 'snow', revision: 'bad' } },
    { ...body, background: 'circuit', extra: true },
  ]) expect((await post(payload)).status).toBe(400)
  expect((await post({ ...body, background: 'circuit' }, false)).status).toBe(400)
  vi.mocked(requirePublishedBackground).mockRejectedValueOnce(new HttpError(404, 'Card background not found.'))
  expect((await post({ ...body, background: { id: 'snow', revision: 'a'.repeat(64) } })).status).toBe(404)
  expect(db.writeCount).toBe(0)
})

it('rejects malformed requests before accessing storage', async () => {
  for (const payload of [
    {}, { ...body, extra: true }, { ...body, outfitId: 'blue:stock-vehicle' },
    { ...body, framing: { x: 0, y: 0, scale: 2 } }, { ...body, framing: { x: 0, y: 0, scale: 1, extra: true } },
    { ...body, expectedRevision: -1 }, { ...body, expectedRevision: 0.5 },
  ]) {
    expect((await adminSeasonCardFramingHandler(request('POST', payload), context)).status).toBe(400)
  }
  expect(db.reads).toBe(0)
  expect(db.writeCount).toBe(0)
})

it('rejects stale revisions and concurrent creation or replacement', async () => {
  db.race = true
  expect((await adminSeasonCardFramingHandler(request('POST'), context)).status).toBe(409)
  db.race = false
  await publishSeasonCardFraming(id, DEFAULT_CARD_FRAMING, 0)
  await expect(publishSeasonCardFraming(other, DEFAULT_CARD_FRAMING, 0)).rejects.toMatchObject({ status: 409 })
  expect(db.writeCount).toBe(2)
  db.race = true
  await expect(publishSeasonCardFraming(other, DEFAULT_CARD_FRAMING, 1)).rejects.toMatchObject({ status: 409 })
  expect(await readSeasonCardFraming()).toEqual({ revision: 1, cards: { [id]: DEFAULT_CARD_FRAMING } })
})

it('rejects corrupt stored data without exposing or overwriting it', async () => {
  await publishSeasonCardFraming(id, DEFAULT_CARD_FRAMING, 0)
  if (!db.row) throw new Error('Missing row')
  db.row.framing = { revision: 1, cards: { invalid: DEFAULT_CARD_FRAMING } }
  await expect(readSeasonCardFraming()).rejects.toThrow('Invalid season card framing record')
  await expect(publishSeasonCardFraming(other, DEFAULT_CARD_FRAMING, 1)).rejects.toThrow('Invalid season card framing record')
  expect(db.writeCount).toBe(1)
  expect((await seasonCardFramingHandler(request('GET', {}, 'https://game.example'), context)).status).toBe(503)
})

it('limits public access to allowed origins and read-only methods', async () => {
  expect((await seasonCardFramingHandler(request('GET', {}, 'https://evil.example'), context)).status).toBe(403)
  expect((await seasonCardFramingHandler(request('POST', {}, 'https://game.example'), context)).status).toBe(405)
  expect((await seasonCardFramingHandler(request('OPTIONS', {}, 'https://game.example'), context)).status).toBe(204)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await seasonCardFramingHandler(request('GET', {}, 'https://game.example'), context)).status).toBe(503)
  expect(db.reads).toBe(0)
})
