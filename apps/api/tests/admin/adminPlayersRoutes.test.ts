import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InvocationContext } from '@azure/functions'
import { testRequest } from '../httpScenario.js'
import { giftRecipientToken } from '../../src/admin/adminGiftRecipient.js'
import { adminPlayersHandler } from '../../src/admin/adminPlayersRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { authorizeModerator } from '../../src/admin/adminIdentity.js'
import { getConfig } from '../../src/infrastructure/config.js'
import type { DriverProgress } from '../../src/progression/driverProgress.js'
import { readPaintHistoryPage, readProgress } from '../../src/progression/repository.js'
import { readPlayerLastConnectedAt } from '../../src/auth/playerPresence.js'
import { registeredPlayerName, resolveChallengeRecipient } from '../../src/auth/playerNames.js'
import { createPaintInventory } from '../../../../src/domain/progression/carPaint.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({ ...(await importOriginal<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({ endpoint: 'test' })) }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn(), readPaintHistoryPage: vi.fn() }))
vi.mock('../../src/auth/playerPresence.js', () => ({ readPlayerLastConnectedAt: vi.fn() }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: vi.fn(), resolveChallengeRecipient: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown, method = 'POST', origin = ADMIN_ORIGIN) =>
  testRequest(method, { headers: { origin }, json: body })
const progress = {
  id: 'progress', userId: '12345', schemaVersion: 1 as const, revision: 4, activityWeek: 10,
  ledger: { version: 3 as const, balance: 15, inventory: { ...createPaintInventory(), blue: 15 }, daily: { id: 1, counts: {}, builtTracks: [], claimed: [] }, weekly: { id: 2, counts: {}, builtTracks: [], claimed: [] } },
  ownedOutfits: ['outfit-a'], equippedOutfits: {}, legacyImported: false, activityIds: [],
}

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(readProgress).mockResolvedValue(progress)
  vi.mocked(readPaintHistoryPage).mockResolvedValue({ items: [
    { id: 'paint:quest:private-source', kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, sequence: 2, timestamp: 1_800_000_000_000, type: 'quest-reward', sourceId: 'private-source', delta: { blue: 3 } },
  ] })
  vi.mocked(readPlayerLastConnectedAt).mockResolvedValue(1_799_999_999_999)
  vi.mocked(resolveChallengeRecipient).mockResolvedValue('12345')
  vi.mocked(registeredPlayerName).mockResolvedValue('Driver Name')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('resolves exact display names and returns counted inventory without exposing the account ID', async () => {
  const response = await adminPlayersHandler(request({ mode: 'name', value: 'Driver Name' }), context)
  expect(response).toMatchObject({ status: 200, jsonBody: { displayName: 'Driver Name', progress: { inventory: { balance: 15 } } } })
  expect(response.jsonBody).not.toHaveProperty('id')
  expect(response.jsonBody.giftRecipientToken).toBe(giftRecipientToken('12345'))
  expect(response.jsonBody.progress.inventory.items).toContainEqual({ color: 'blue', label: 'Blue', quantity: 15 })
  expect(resolveChallengeRecipient).toHaveBeenCalledWith(getConfig(), 'Driver Name')
  expect(response.jsonBody.progress).toMatchObject({ lastConnectedAt: 1_799_999_999_999,
    recentPaint: [{ type: 'quest-reward', at: 1_800_000_000_000, delta: 3 }],
    optionalData: { presence: 'available', paintHistory: 'available' } })
  expect(response.jsonBody.progress.recentPaint[0]).not.toHaveProperty('sourceId')
  expect(response.jsonBody.progress.recentPaint[0]).not.toHaveProperty('id')
  expect(readPaintHistoryPage).toHaveBeenCalledWith(getConfig(), '12345', (progress.paintSequence ?? 0) + 1, 5)
})

it('supports numeric account ID lookup and filters private storage fields', async () => {
  const response = await adminPlayersHandler(request({ mode: 'id', value: '12345' }), context)
  expect(response).toMatchObject({ status: 200, jsonBody: { id: '12345', displayName: 'Driver Name', progress: { ownedOutfits: ['outfit-a'] } } })
  expect(response.jsonBody.giftRecipientToken).toBe(giftRecipientToken('12345'))
  expect(response.jsonBody.progress).not.toHaveProperty('userId')
  expect(response.jsonBody.progress).not.toHaveProperty('_etag')
  expect(resolveChallengeRecipient).not.toHaveBeenCalled()
})

it('shows Career progress and authorization timing without exposing the active ticket ID', async () => {
  const active = {
    course: 'training-course', masteryEligible: true, car: 'blue', difficulty: 'easy', mode: 'normal',
    personalGhost: false, issuedAt: 1_800_000_000_000, expiresAt: 1_800_001_800_000,
  } as const
  const ticketId = '1761130d-ecc2-4402-a608-4a679135d595'
  const receipts = [{ raceId: '2546ea6c-caf5-4d7d-8d56-9694dae8c24c', xp: 5, newStars: 1, totalXp: 5 }]
  const driverProgress: DriverProgress = { totalXp: 5, mastery: {}, receipts, active: { ...active, id: ticketId } }
  vi.mocked(readProgress).mockResolvedValueOnce({ ...progress, id: 'progress', driverProgress })
  const result = await adminPlayersHandler(request({ mode: 'name', value: 'Driver Name' }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody.progress.driverProgress).toEqual({ totalXp: 5, mastery: {}, receipts, active })
  expect(JSON.stringify(result.jsonBody)).not.toContain(ticketId)
})

it('requires owner authorization and reports absent names or progress', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'denied'))
  expect(await adminPlayersHandler(request({ mode: 'id', value: '12345' }), context)).toMatchObject({ status: 403 })
  expect(readPlayerLastConnectedAt).not.toHaveBeenCalled()
  expect(readPaintHistoryPage).not.toHaveBeenCalled()
  vi.mocked(resolveChallengeRecipient).mockResolvedValueOnce(null)
  expect(await adminPlayersHandler(request({ mode: 'name', value: 'Missing Name' }), context)).toMatchObject({ status: 404 })
  vi.mocked(readProgress).mockResolvedValueOnce(null)
  expect(await adminPlayersHandler(request({ mode: 'id', value: '98765' }), context)).toMatchObject({ status: 404 })
})

it('keeps the core lookup available when optional presence or history reads fail', async () => {
  vi.mocked(readPlayerLastConnectedAt).mockRejectedValueOnce(new Error('presence unavailable'))
  vi.mocked(readPaintHistoryPage).mockRejectedValueOnce(new Error('history unavailable'))
  const result = await adminPlayersHandler(request({ mode: 'name', value: 'Driver Name' }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { displayName: 'Driver Name', progress: {
    lastConnectedAt: null, recentPaint: [], optionalData: { presence: 'unavailable', paintHistory: 'unavailable' },
  } } })
})

it('rejects invalid IDs, bad origins, and unsupported methods', async () => {
  expect(await adminPlayersHandler(request({ mode: 'id', value: 'not-numeric' }), context)).toMatchObject({ status: 400 })
  expect(await adminPlayersHandler(request({ mode: 'name', value: 'X' }), context)).toMatchObject({ status: 400 })
  expect(await adminPlayersHandler(request({ mode: 'id', value: '1' }, 'POST', 'https://attacker.example'), context)).toMatchObject({ status: 403 })
  expect(await adminPlayersHandler(request({}, 'GET'), context)).toMatchObject({ status: 405 })
})

it('returns Shop ownership and balance in the admin recipient lookup', async () => {
  const shop = { coins: 75, owned: [{ car: 'red', item: 'streaks' }], equipped: { red: { streaks: 'blue' } } } as const
  vi.mocked(readProgress).mockResolvedValueOnce({ ...progress, shop })
  const result = await adminPlayersHandler(request({ mode: 'id', value: '12345' }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { progress: { shop } } })
})
