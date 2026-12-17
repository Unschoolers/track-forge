import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { createAdminRouteHandler } from '../../src/admin/adminRoute.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { HttpError, response } from '../../src/http/http.js'
import { VerifierUnavailable } from '../../src/verification/verifierFailure.js'

vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: vi.fn() }))
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }) }) as HttpRequest
afterEach(() => vi.clearAllMocks())

it('checks origin, handles preflight, restricts methods, and authenticates before dispatch', async () => {
  const run = vi.fn(() => response(200, { ok: true }, ADMIN_ORIGIN))
  const handler = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Unavailable.', handle: run })
  expect(await handler(request('GET', 'https://evil.example'), context)).toMatchObject({ status: 403 })
  expect(await handler(request('OPTIONS'), context)).toMatchObject({ status: 204 })
  expect(await handler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(authorizeModerator).toHaveBeenCalledTimes(1)
  expect(run).not.toHaveBeenCalled()
  expect(await handler(request(), context)).toMatchObject({ status: 200 })
  expect(authorizeModerator).toHaveBeenCalledTimes(2)
  expect(run).toHaveBeenCalledTimes(1)
})

it('returns authorization errors and logs unexpected handler failures as service errors', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Owner only.'))
  const handler = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Health check unavailable.', handle: () => response(200) })
  expect(await handler(request(), context)).toMatchObject({ status: 403, jsonBody: { error: 'Owner only.' } })
  vi.mocked(authorizeModerator).mockResolvedValueOnce()
  const failing = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Health check unavailable.', handle: () => { throw new Error('private detail') } })
  expect(await failing(request(), context)).toMatchObject({ status: 503, jsonBody: { error: 'Health check unavailable.' } })
  expect(context.error).toHaveBeenCalledWith('Health check unavailable.', expect.stringContaining('"errorType":"Error"'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('private detail')
})

it('records a verifier diagnostic cause while returning the unchanged public error', async () => {
  const handler = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Recovery unavailable.',
    handle: () => { throw new VerifierUnavailable('upstream', 401) } })
  expect(await handler(request(), context)).toMatchObject({ status: 503, jsonBody: { error: 'Race verification temporarily unavailable.' } })
  expect(context.error).toHaveBeenCalledWith('Recovery unavailable.', expect.stringContaining('Verifier upstream HTTP failure.'))
  expect(context.error).toHaveBeenCalledWith('Recovery unavailable.', expect.stringContaining('"status":401'))
})
