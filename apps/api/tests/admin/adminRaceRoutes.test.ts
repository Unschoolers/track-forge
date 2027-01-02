import { testContext, testRequest } from '../httpScenario.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { adminRaceHandler } from '../../src/admin/races/adminRaceRoutes.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { registeredPlayerName, resolveChallengeRecipient } from '../../src/auth/playerNames.js'
import { readProgress } from '../../src/progression/repository.js'
import { createPaintInventory } from '../../../../src/domain/progression/carPaint.js'
import { emptyDriverProgress } from '../../src/progression/driverProgress.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/admin/adminIdentity.js')>()), authorizeModerator: vi.fn(),
}))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({ endpoint: 'test' })) }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: vi.fn(), resolveChallengeRecipient: vi.fn() }))

const context = testContext()
const request = (body: unknown, origin = ADMIN_ORIGIN) => testRequest('POST', { headers: { origin }, json: body })
const id = '12345'
const raceId = '01234567-0123-0123-0123-0123456789ab'
const lookup = { mode: 'name', value: 'Driver Name' }
const receipt = { raceId, xp: 0, newStars: 0, totalXp: 100 }
const progress = {
  id: 'progress', userId: id, schemaVersion: 1 as const, revision: 4, activityWeek: 10,
  ledger: { version: 3 as const, balance: 0, inventory: createPaintInventory(), daily: { id: 1, counts: {}, builtTracks: [], claimed: [] }, weekly: { id: 2, counts: {}, builtTracks: [], claimed: [] } },
  ownedOutfits: [], equippedOutfits: {}, legacyImported: false, activityIds: [],
  driverProgress: { ...emptyDriverProgress(), receipts: [receipt] },
}
const list = adminRaceHandler('list')
const detail = adminRaceHandler('detail')

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(readProgress).mockResolvedValue(progress)
  vi.mocked(resolveChallengeRecipient).mockResolvedValue(id)
  vi.mocked(registeredPlayerName).mockResolvedValue('Driver Name')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('returns only the safe receipt projection and performs one player-scoped progress read', async () => {
  const result = await list(request(lookup), context)
  expect(result).toMatchObject({ status: 200, headers: { 'Cache-Control': 'no-store' },
    jsonBody: { displayName: 'Driver Name', retainedCount: 1, receipts: [{ raceId, xp: 0, newStars: 0 }] } })
  expect(result.jsonBody).not.toHaveProperty('id')
  expect(result.jsonBody).not.toHaveProperty('userId')
  expect(result.jsonBody).not.toHaveProperty('ledger')
  expect(readProgress).toHaveBeenCalledTimes(1)
  expect(readProgress).toHaveBeenCalledWith({ endpoint: 'test' }, id)
})

it('does not search another account when a race ID is absent from the selected player', async () => {
  vi.mocked(readProgress).mockResolvedValueOnce({ ...progress, userId: '67890', driverProgress: emptyDriverProgress() })
  const result = await detail(request({ mode: 'id', value: '67890', raceId }), context)
  expect(result).toMatchObject({ status: 200, jsonBody: { status: 'not-recorded' } })
  expect(result.jsonBody).not.toHaveProperty('xp')
  expect(readProgress).toHaveBeenCalledTimes(1)
  expect(readProgress).toHaveBeenCalledWith({ endpoint: 'test' }, '67890')
})

it('denies non-owner and foreign origin before storage and validates input', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Denied'))
  expect(await list(request(lookup), context)).toMatchObject({ status: 403 })
  expect(await list(request(lookup, 'https://attacker.example'), context)).toMatchObject({ status: 403 })
  expect(await detail(request({ ...lookup, raceId: 'bad' }), context)).toMatchObject({ status: 400 })
  expect(await list(request({ ...lookup, cursor: 'bad' }), context)).toMatchObject({ status: 400 })
  expect(readProgress).not.toHaveBeenCalled()
})

it('rejects a previously selected name when it resolves to a different player', async () => {
  const first = await list(request(lookup), context)
  vi.mocked(readProgress).mockClear()
  vi.mocked(resolveChallengeRecipient).mockResolvedValueOnce('67890')
  expect(await detail(request({ ...lookup, raceId, binding: first.jsonBody.binding }), context)).toMatchObject({ status: 409 })
  expect(readProgress).not.toHaveBeenCalled()
})
