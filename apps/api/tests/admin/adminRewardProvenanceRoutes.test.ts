import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { adminRewardProvenanceHandler } from '../../src/admin/adminRewardProvenanceRoutes.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { listRewardProvenance } from '../../src/progression/rewardProvenanceQuery.js'
import { readProgress } from '../../src/progression/repository.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('../../src/admin/adminIdentity.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/admin/adminIdentity.js')>(), authorizeModerator: vi.fn(),
}))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({})) }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/progression/rewardProvenanceQuery.js', () => ({ listRewardProvenance: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown, method = 'POST', origin = ADMIN_ORIGIN) => ({
  method, headers: new Headers({ origin }), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(readProgress).mockResolvedValue({} as NonNullable<Awaited<ReturnType<typeof readProgress>>>)
  vi.mocked(listRewardProvenance).mockResolvedValue({
    items: [], includeTest: false, coverage: { nonPaint: 'recorded-provenance-and-claimed-gifts',
      paint: 'recorded-reward-transactions', historical: 'paint-and-claimed-cosmetic-gifts' },
  })
})
afterEach(() => { vi.unstubAllEnvs() })

it('requires the configured owner and exact admin origin before any player reads', async () => {
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'denied'))
  expect(await adminRewardProvenanceHandler(request({ userId: '111' }), context)).toMatchObject({ status: 403 })
  expect(await adminRewardProvenanceHandler(request({ userId: '111' }, 'POST', 'https://invalid.example'), context))
    .toMatchObject({ status: 403 })
  expect(readProgress).not.toHaveBeenCalled()
  expect(listRewardProvenance).not.toHaveBeenCalled()
})

it('accepts exact player and season with explicit test opt-in, returning non-cacheable evidence', async () => {
  const body = { userId: '111', seasonId: 'winter-legends-2026', includeTest: true, cursor: 'opaque' }
  const result = await adminRewardProvenanceHandler(request(body), context)
  expect(result).toMatchObject({ status: 200, headers: { 'Cache-Control': 'no-store' }, jsonBody: { items: [] } })
  expect(requireAccountNotDeleting).toHaveBeenCalledWith(getConfig(), '111')
  expect(readProgress).toHaveBeenCalledWith(getConfig(), '111')
  expect(listRewardProvenance).toHaveBeenCalledWith(getConfig(), body)
})

it('accepts a stable guest player ID', async () => {
  const userId = 'guest_' + 'a'.repeat(32)
  expect(await adminRewardProvenanceHandler(request({ userId }), context)).toMatchObject({ status: 200 })
  expect(listRewardProvenance).toHaveBeenCalledWith(getConfig(), { userId })
})

it('rejects ambiguous IDs, invalid season or test filters, unknown fields and methods', async () => {
  for (const body of [{ userId: ' 111' }, { userId: 'name' }, { userId: '111', seasonId: '' },
    { userId: '111', seasonId: 'a:b' }, { userId: '111', cursor: null }, { userId: '111', includeTest: 'true' },
    { userId: '111', extra: true }]) {
    expect(await adminRewardProvenanceHandler(request(body), context)).toMatchObject({ status: 400 })
  }
  expect(await adminRewardProvenanceHandler(request({}, 'GET'), context)).toMatchObject({ status: 405 })
  expect(readProgress).not.toHaveBeenCalled()
})

it('does not expose missing or deleting accounts and surfaces storage errors', async () => {
  vi.mocked(readProgress).mockResolvedValueOnce(null)
  expect(await adminRewardProvenanceHandler(request({ userId: '111' }), context)).toMatchObject({ status: 404 })
  vi.mocked(readProgress).mockResolvedValueOnce({ accountDeletionRequestedAt: 1 } as NonNullable<Awaited<ReturnType<typeof readProgress>>>)
  expect(await adminRewardProvenanceHandler(request({ userId: '111' }), context)).toMatchObject({ status: 410 })
  expect(listRewardProvenance).not.toHaveBeenCalled()
  vi.mocked(listRewardProvenance).mockRejectedValueOnce(new Error('storage failed'))
  expect(await adminRewardProvenanceHandler(request({ userId: '111' }), context)).toMatchObject({ status: 503 })
})
