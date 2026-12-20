// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { asTrackId } from '@/domain/model'
import { FORGE_PASS, forgeSpinSourceId } from '@/domain/progression/forgePass'
import { newQuestLedger } from '@/domain/progression/quests'
import { configurePromotionHistory } from '@/infrastructure/storage/promotionHistory'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'
import { DomUiHost } from '@/ui/uiHost'
import { requireFixture } from '../fixtures/requireFixture'
import { createUiRuntime } from './uiRuntime'

const spin = { seasonId: FORGE_PASS.id, day: 1, lane: 'founder' } as const
const sourceId = forgeSpinSourceId(spin)
const ledger = newQuestLedger(FORGE_PASS.startsAt)
const progress = {
  ledger, revision: 1, legacyImported: false, ownedOutfits: [], featuredPaintCar: 'red',
  forgePassV2: { seasonId: FORGE_PASS.id, days: [], cups: [20815], spins: [] },
}
const transaction = {
  type: 'live-event-reward', sourceId, id: `paint:${sourceId}`, sequence: 1, kind: 'paint-transaction',
  timestamp: FORGE_PASS.startsAt, schemaVersion: 1, economyVersion: 1, delta: { gold: 1 },
}

async function fixture(now: number) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  onTestFinished(() => clock.mockRestore())
  window.localStorage.clear()
  configurePromotionHistory(new BrowserStorage())
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '1001', progress }))
  const cloud = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'credential', clearCredentialState: async () => undefined,
  }, transport)
  await cloud.signIn()
  const committed = { ...progress, revision: 2,
    ledger: { ...ledger, balance: 1, inventory: { ...ledger.inventory, gold: 1 } },
    forgePassV2: { ...progress.forgePassV2, spins: [{ ...spin, color: 'gold' }] } }
  const runtime = createUiRuntime()
  const controller = new AppController({
    cloudProgress: cloud, geometry: runtime.geometry, raceSession: runtime.raceSession,
    trackStore: { list: () => [], find: vi.fn(), save: vi.fn(), remove: vi.fn() },
    preferencesStore: { load: () => ({ car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }), save: vi.fn() },
    scoreStore: { forTrack: () => [], record: vi.fn(), removeTrack: vi.fn() },
    createTrackId: () => asTrackId('created'), now: () => now,
  })
  const root = document.createElement('div')
  const host = new DomUiHost(root, controller, { ...runtime, cloudProgress: cloud })
  onTestFinished(() => { host.destroy(); controller.destroy() })
  host.mount()
  await Promise.resolve()
  const tap = (action: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  return { root, tap, cloud, controller, transport, committed }
}

it('opens from the Home promo, lands on the receipted paint and updates Home on close', async () => {
  const { root, tap, controller, transport, committed } = await fixture(FORGE_PASS.startsAt)
  expect(controller.snapshot().overlay.type).toBe('promotion')
  tap('open-promotion')
  expect(controller.snapshot().overlay.type).toBe('forge-pass')
  tap('forge-wheel')
  transport.mockResolvedValueOnce(Response.json({ userId: '1001', progress: committed, transaction }))
  tap('forge-spin')
  await vi.waitFor(() => expect(root.querySelector('.forge-wheel-disc')?.getAttribute('data-landed')).toBe('Super rare'))
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/forge-pass/spin',
    expect.objectContaining({ method: 'POST' }))
  expect(JSON.parse(String(transport.mock.calls.at(-1)?.[1]?.body))).toEqual(spin)
  tap('close-dialog')
  tap('close-dialog')
  await Promise.resolve()
  expect(controller.snapshot().overlay.type).toBe('none')
  expect(controller.snapshot().quests?.ledger.inventory.gold).toBe(1)
  expect(root.querySelector('.pass-shortcut')?.getAttribute('aria-label')).toContain('0 spins')
})

it('keeps earned spins after expiry and rejects a mismatched receipt before changing inventory', async () => {
  const { root, tap, transport, committed, cloud } = await fixture(FORGE_PASS.endsAt)
  expect(root.querySelector('.promotion-modal')).toBeNull()
  tap('open-forge-pass')
  expect(root.textContent).toContain('Season ended')
  transport.mockResolvedValueOnce(Response.json({ userId: '1001', progress: committed, transaction: { ...transaction, delta: { green: 1 } } }))
  await expect(cloud.spinForgeWheel(spin)).rejects.toThrow('Wheel result')
  expect(cloud.snapshot()?.progress?.revision).toBe(1)
})
