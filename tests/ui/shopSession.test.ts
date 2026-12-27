// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { ShopConflict } from '@/application/progression/shopClient'
import { newQuestLedger } from '@/domain/progression/quests'
import type { ShopCommand } from '@/domain/progression/shopCommand'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { emptyShopWallet } from '@/domain/progression/shopWallet'
import { ShopSession } from '@/ui/shopSession'

const purchase = { kind: 'purchase', expectedRevision: 3, price: 200, lines: [], rate: 5, offerRevision: 1,
  key: { car: 'blue', item: 'metallic' } } as const

function fixture(cached?: typeof DEFAULT_SHOP_CONFIG) {
  let epoch = 1
  let revision = 3
  let serverRevision = 3
  const update = vi.fn()
  const current = (): CloudAccount => ({ accountKind: 'guest', userId: 'guest', progress: {
    ledger: newQuestLedger(0), equippedOutfits: {}, ownedOutfits: [], revision, legacyImported: true,
    shop: { ...emptyShopWallet(), coins: revision === 3 ? 200 : 0 },
  } })
  const submit = vi.fn(async (command: ShopCommand) => {
    serverRevision++
    return { command, operationId: command.operationId, timestamp: 120, credited: 0, spent: 200, balance: 0 }
  })
  const getConfig = vi.fn(async () => DEFAULT_SHOP_CONFIG)
  const recover = vi.fn(async () => null)
  const refresh = vi.fn(async () => { revision = serverRevision; return current() })
  const client = { shop: { submit, getConfig, recover, lastPublishedConfig: () => cached }, accountEpoch: () => epoch, snapshot: current, refresh }
  const session = new ShopSession(client as unknown as CloudProgressPort, update)
  return { session, submit, refresh, recover, getConfig, update, switchProfile: () => { epoch++ } }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('refreshes published terms in a foreground storefront without reloading player inventory', async () => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const { session, getConfig, refresh, update } = fixture()
  await session.load()
  getConfig.mockResolvedValueOnce({ ...DEFAULT_SHOP_CONFIG, revision: 2, rate: 7 })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(session.model('blue').config.rate).toBe(7)
  expect(refresh).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledTimes(2)
  session.dispose()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(getConfig).toHaveBeenCalledTimes(2)
})

it('checks for a pending receipt and refreshes confirmed ownership before offering equip', async () => {
  const { session, submit, refresh, recover } = fixture()
  await session.load()
  expect(recover).toHaveBeenCalledOnce()
  const response = await session.submit(purchase, new AbortController().signal)
  expect(response.ok).toBe(true)
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ ...purchase, operationId: expect.any(String) })
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(session.model('blue').wallet.coins).toBe(0)
  expect(session.model('blue').guest).toBe(true)
  session.dispose()
})

it('blocks stale sessions and restores no cached storefront on an account change', async () => {
  const { session, submit, switchProfile } = fixture()
  await session.load()
  switchProfile()
  expect((await session.submit(purchase, new AbortController().signal)).ok).toBe(false)
  expect(submit).not.toHaveBeenCalled()
  expect(session.active()).toBe(false)
  session.dispose()
})

it('reloads the wallet and offer after a conflict and never resubmits on its own', async () => {
  const { session, submit, getConfig, refresh } = fixture()
  await session.load()
  submit.mockRejectedValueOnce(new ShopConflict('Price changed'))
  const result = await session.submit(purchase, new AbortController().signal)
  expect(result.ok).toBe(false)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(getConfig).toHaveBeenCalledTimes(2)
  expect(submit).toHaveBeenCalledOnce()
  session.dispose()
})

it('refreshes the account even when the last committed receipt was already acknowledged', async () => {
  const { session, refresh } = fixture()
  await session.load()
  refresh.mockRejectedValueOnce(new Error('Network lost after confirmation'))
  const result = await session.submit(purchase, new AbortController().signal)
  expect(result.ok).toBe(true)
  expect(session.model('blue').unavailable).toContain('Saved')
  await session.load()
  expect(session.model('blue')).toMatchObject({ revision: 4, wallet: { coins: 0 } })
  expect(session.model('blue').unavailable).toBeUndefined()
  session.dispose()
})

it('previews published offers immediately but requires fresh terms before spending', async () => {
  const { session, submit, getConfig } = fixture(DEFAULT_SHOP_CONFIG)
  expect(session.model('blue').config).toBe(DEFAULT_SHOP_CONFIG)
  expect(session.model('blue').loading).toBe('Checking prices and inventory…')
  expect(session.model('blue').unavailable).toBe(session.model('blue').loading)
  expect((await session.submit(purchase, new AbortController().signal)).ok).toBe(false)
  expect(submit).not.toHaveBeenCalled()
  getConfig.mockResolvedValueOnce({ ...DEFAULT_SHOP_CONFIG, revision: 42 })
  await session.load()
  expect(session.model('blue').config.revision).toBe(42)
  expect(session.model('blue').unavailable).toBeUndefined()
  session.dispose()
})

it('announces a fresh read without removing cached offers and distinguishes a failed refresh', async () => {
  const { session, getConfig, update, submit } = fixture(DEFAULT_SHOP_CONFIG)
  await session.load()
  expect(session.model('blue').loading).toBeUndefined()
  getConfig.mockRejectedValueOnce(new Error('Offline'))
  const pending = session.load()
  expect(session.model('blue').config).toBe(DEFAULT_SHOP_CONFIG)
  expect(session.model('blue').loading).toBe('Checking prices and inventory…')
  expect(update).toHaveBeenCalledTimes(2)
  expect((await session.submit(purchase, new AbortController().signal)).ok).toBe(false)
  expect(submit).not.toHaveBeenCalled()
  await pending
  expect(session.model('blue').loading).toBeUndefined()
  expect(session.model('blue').unavailable).toContain('Reconnect')
  session.dispose()
})
