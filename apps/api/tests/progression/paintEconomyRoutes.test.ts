import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { app } from '@azure/functions'
import { paintWalletAuditHandler, paintEconomyHandler, registerPaintEconomyRoutes } from '../../src/progression/paintEconomyRoutes.js'
import { inspectPaintWallet, paintEconomyPage } from '../../src/progression/repository.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/progression/repository.js', () => ({ inspectPaintWallet: vi.fn(), paintEconomyPage: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (query: string) => ({ method: 'GET', query: new URLSearchParams(query) }) as unknown as HttpRequest

it('registers operator routes with function-level authorization', () => {
  registerPaintEconomyRoutes()
  expect(app.http).toHaveBeenCalledWith('trackForgePaintWalletAudit', expect.objectContaining({ authLevel: 'function', methods: ['GET'] }))
  expect(app.http).toHaveBeenCalledWith('trackForgePaintEconomy', expect.objectContaining({ authLevel: 'function', methods: ['GET'] }))
})

it('fails closed when disabled and rejects invalid or unbounded requests', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await paintWalletAuditHandler(request('userId=123'), context)).status).toBe(404)
  expect((await paintEconomyHandler(request('from=0&to=1'), context)).status).toBe(404)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  expect((await paintWalletAuditHandler(request('userId=a%2Fb'), context)).status).toBe(400)
  expect((await paintEconomyHandler(request('from=0&to=9999999999'), context)).status).toBe(400)
  expect(inspectPaintWallet).not.toHaveBeenCalled()
  expect(paintEconomyPage).not.toHaveBeenCalled()
})

it('returns a missing wallet without creating it and passes a validated date interval', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(inspectPaintWallet).mockResolvedValue(null)
  expect((await paintWalletAuditHandler(request('userId=123'), context)).status).toBe(404)
  expect(inspectPaintWallet).toHaveBeenCalledWith(expect.anything(), '123')
  expect((await paintEconomyHandler(request('from=0&to=1000&cursor=next'), context)).status).toBe(200)
  expect(paintEconomyPage).toHaveBeenCalledWith(expect.anything(), 0, 1000, 'next')
})
