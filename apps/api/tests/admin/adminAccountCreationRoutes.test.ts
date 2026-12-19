import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { DEFAULT_ACCOUNT_CREATION_RULES } from '../../../../src/domain/progression/accountCreationRules.js'
import { adminAccountCreationHandler } from '../../src/admin/adminAccountCreationRoutes.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { freshAccountCreationSettings, updateAccountCreationSettings } from '../../src/auth/accountCreationConfig.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({ databaseId: 'test' })) }))
vi.mock('../../src/auth/accountCreationConfig.js', () => ({ freshAccountCreationSettings: vi.fn(), updateAccountCreationSettings: vi.fn() }))
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body: unknown = {}, origin = ADMIN_ORIGIN) => ({
  method, headers: new Headers({ origin }), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
afterEach(() => vi.clearAllMocks())

it('requires the owner and approved origin before reading or changing policy', async () => {
  expect(await adminAccountCreationHandler(request('GET', {}, 'https://evil.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Owner required.'))
  expect(await adminAccountCreationHandler(request('POST'), context)).toMatchObject({ status: 403 })
  expect(freshAccountCreationSettings).not.toHaveBeenCalled()
  expect(updateAccountCreationSettings).not.toHaveBeenCalled()
})

it('returns fresh settings and passes revision and rules to the update boundary', async () => {
  const settings = { revision: 2, rules: DEFAULT_ACCOUNT_CREATION_RULES }
  vi.mocked(freshAccountCreationSettings).mockResolvedValueOnce(settings)
  vi.mocked(updateAccountCreationSettings).mockResolvedValueOnce(settings)
  expect(await adminAccountCreationHandler(request('GET'), context)).toMatchObject({ status: 200, jsonBody: settings })
  expect(await adminAccountCreationHandler(request('POST', { expectedRevision: 1, rules: settings.rules }), context))
    .toMatchObject({ status: 200, jsonBody: settings })
  expect(updateAccountCreationSettings).toHaveBeenCalledWith({ databaseId: 'test' }, 1, settings.rules)
})

it('rejects malformed requests and preserves revision conflicts', async () => {
  expect(await adminAccountCreationHandler(request('POST', { rules: {} }), context)).toMatchObject({ status: 400 })
  expect(updateAccountCreationSettings).not.toHaveBeenCalled()
  vi.mocked(updateAccountCreationSettings).mockRejectedValueOnce(new HttpError(409, 'Reload.'))
  expect(await adminAccountCreationHandler(request('POST', { expectedRevision: 0, rules: {} }), context))
    .toMatchObject({ status: 409 })
})
