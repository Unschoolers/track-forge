import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminPlayersHandler } from './adminPlayersRoutes.js'
import { ADMIN_ORIGIN } from './adminIdentity.js'
import { authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { readProgress } from './repository.js'
import { registeredPlayerName, resolveChallengeRecipient } from './playerNames.js'
import { createPaintInventory } from '../../../src/domain/progression/carPaint.js'
import { HttpError } from './http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./adminIdentity.js', async importOriginal => ({ ...(await importOriginal<typeof import('./adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn(() => ({ endpoint: 'test' })) }))
vi.mock('./repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('./playerNames.js', () => ({ registeredPlayerName: vi.fn(), resolveChallengeRecipient: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown, method = 'POST', origin = ADMIN_ORIGIN) => ({
  method, headers: new Headers({ origin }), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
const progress = {
  id: 'progress', userId: '12345', schemaVersion: 1 as const, revision: 4, activityWeek: 10,
  ledger: { version: 3 as const, balance: 15, inventory: { ...createPaintInventory(), blue: 15 }, daily: { id: 1, counts: {}, builtTracks: [], claimed: [] }, weekly: { id: 2, counts: {}, builtTracks: [], claimed: [] } },
  ownedOutfits: ['outfit-a'], equippedOutfits: {}, legacyImported: false, activityIds: [],
}

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(readProgress).mockResolvedValue(progress)
  vi.mocked(resolveChallengeRecipient).mockResolvedValue('12345')
  vi.mocked(registeredPlayerName).mockResolvedValue('Driver Name')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('resolves exact display names and returns counted inventory without exposing the account ID', async () => {
  const response = await adminPlayersHandler(request({ mode: 'name', value: 'Driver Name' }), context)
  expect(response).toMatchObject({ status: 200, jsonBody: { displayName: 'Driver Name', progress: { inventory: { balance: 15 } } } })
  expect(response.jsonBody).not.toHaveProperty('id')
  expect(response.jsonBody.progress.inventory.items).toContainEqual({ color: 'blue', label: 'Blue', quantity: 15 })
  expect(resolveChallengeRecipient).toHaveBeenCalledWith(getConfig(), 'Driver Name')
})

it('supports numeric account ID lookup and filters private storage fields', async () => {
  const response = await adminPlayersHandler(request({ mode: 'id', value: '12345' }), context)
  expect(response).toMatchObject({ status: 200, jsonBody: { id: '12345', displayName: 'Driver Name', progress: { ownedOutfits: ['outfit-a'] } } })
  expect(response.jsonBody.progress).not.toHaveProperty('userId')
  expect(response.jsonBody.progress).not.toHaveProperty('_etag')
  expect(resolveChallengeRecipient).not.toHaveBeenCalled()
})

it('requires owner authorization and reports absent names or progress', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'denied'))
  expect(await adminPlayersHandler(request({ mode: 'id', value: '12345' }), context)).toMatchObject({ status: 403 })
  vi.mocked(resolveChallengeRecipient).mockResolvedValueOnce(null)
  expect(await adminPlayersHandler(request({ mode: 'name', value: 'Missing Name' }), context)).toMatchObject({ status: 404 })
  vi.mocked(readProgress).mockResolvedValueOnce(null)
  expect(await adminPlayersHandler(request({ mode: 'id', value: '98765' }), context)).toMatchObject({ status: 404 })
})

it('rejects invalid IDs, bad origins, and unsupported methods', async () => {
  expect(await adminPlayersHandler(request({ mode: 'id', value: 'not-numeric' }), context)).toMatchObject({ status: 400 })
  expect(await adminPlayersHandler(request({ mode: 'name', value: 'X' }), context)).toMatchObject({ status: 400 })
  expect(await adminPlayersHandler(request({ mode: 'id', value: '1' }, 'POST', 'https://attacker.example'), context)).toMatchObject({ status: 403 })
  expect(await adminPlayersHandler(request({}, 'GET'), context)).toMatchObject({ status: 405 })
})
