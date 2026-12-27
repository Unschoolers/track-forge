// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { asTrackId } from '@/domain/model'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { rewardBackControl } from '@/ui/dialogController'
import { FORGE_PASS, FORGE_REWARD_SLOTS, forgeSpinSourceId } from '@/domain/progression/forgePass'
import { newQuestLedger } from '@/domain/progression/quests'
import { configurePromotionHistory } from '@/infrastructure/storage/promotionHistory'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { DomUiHost } from '@/ui/uiHost'
import { requireFixture } from '../fixtures/requireFixture'
import { createUiRuntime } from './uiRuntime'

const poster = { id: 'snow-trail', revision: 'f'.repeat(64) }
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

async function fixture(now: number, seed = { ...progress, forgePassV2: { ...progress.forgePassV2, days: [] as number[] } }) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  onTestFinished(() => clock.mockRestore())
  window.localStorage.clear()
  configurePromotionHistory(new BrowserStorage())
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '1001', progress: seed }))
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
  const readPoster = vi.fn(async (id: string) => id === FORGE_PASS.id ? poster : null)
  const host = new DomUiHost(root, controller, { ...runtime, cloudProgress: cloud, readPoster })
  onTestFinished(() => { host.destroy(); controller.destroy() })
  host.mount()
  await Promise.resolve()
  const tap = (action: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  return { root, tap, cloud, controller, transport, committed }
}

it('keeps the live pass artwork with the reward headings and restores it after a preview', async () => {
  const { root, tap } = await fixture(FORGE_PASS.startsAt)
  expect(root.querySelector('.promotion-artwork img')?.getAttribute('src')).toBe(cardBackgroundUrl(poster))
  expect(root.querySelector('.pass-shortcut img')?.getAttribute('src')).toBe(cardBackgroundUrl(poster))
  tap('open-promotion')
  await Promise.resolve()
  const banner = requireFixture(root.querySelector<HTMLImageElement>('.forge-hero img'))
  expect(banner.getAttribute('src')).toBe(cardBackgroundUrl(poster))
  const reward = requireFixture(root.querySelector<HTMLImageElement>('.forge-road .forge-row:last-child .forge-cell:last-child img'))
  expect(reward.src).not.toBe(banner.src)
  expect(reward.closest('.forge-cell')?.textContent).toContain("Santa's Sleigh")
  const heading = requireFixture(root.querySelector('.forge-road-heading'))
  const road = requireFixture(root.querySelector('.forge-road'))
  expect(heading.querySelector('.forge-hero img')).toBe(banner)
  expect(heading.querySelector('.forge-labels')).not.toBeNull()
  expect(heading.parentElement).toBe(root.querySelector('.modal-body'))
  expect(heading.parentElement).toBe(road.parentElement)
  expect(heading.nextElementSibling).toBe(road)
  tap('forge-card-4')
  expect(root.querySelector('.racer-reveal')).not.toBeNull()
  tap('close-dialog')
  await Promise.resolve()
  expect(root.querySelector('.forge-road-heading .forge-hero img')?.getAttribute('src')).toBe(cardBackgroundUrl(poster))
})

it('opens from the Home promo, lands on the receipted paint and updates Home on close', async () => {
  const { root, tap, controller, transport, committed } = await fixture(FORGE_PASS.startsAt)
  expect(controller.snapshot().overlay.type).toBe('promotion')
  tap('open-promotion')
  expect(controller.snapshot().overlay.type).toBe('forge-pass')
  tap('forge-wheel')
  transport.mockResolvedValueOnce(Response.json({ userId: '1001', progress: committed, transaction }))
  tap('forge-spin')
  await vi.waitFor(() => expect(root.querySelector('.paint-reward-card[data-paint-color=gold]')?.getAttribute('data-paint-rarity')).toBe('Super rare'))
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/forge-pass/spin?backgrounds=1',
    expect.objectContaining({ method: 'POST' }))
  expect(JSON.parse(String(transport.mock.calls.at(-1)?.[1]?.body))).toEqual(spin)
  tap('dismiss-paint-reward')
  expect(root.querySelector('[data-reward-state=won] [data-paint-color=gold]')).not.toBeNull()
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

it('keeps manual play on the wheel while spins remain and Auto returns to the pass at zero', async () => {
  const pass = { ...progress.forgePassV2, days: [ledger.daily.id] }
  const slots = FORGE_REWARD_SLOTS.filter(slot => slot.reward?.kind === 'spin').slice(0, 3)
    .map(({ day, lane }) => ({ seasonId: FORGE_PASS.id, day, lane }))
  const { root, tap, transport, controller } = await fixture(FORGE_PASS.startsAt, { ...progress, forgePassV2: pass })
  transport.mockClear()
  slots.forEach((slot, index) => {
    const source = forgeSpinSourceId(slot)
    const sequence = index + 1
    const updated = { ...progress, revision: sequence + 1,
      ledger: { ...ledger, balance: sequence, inventory: { ...ledger.inventory, gold: sequence } },
      forgePassV2: { ...pass, spins: slots.slice(0, sequence).map(item => ({ ...item, color: 'gold' })) } }
    const receipt = { ...transaction, sourceId: source, id: `paint:${source}`, sequence }
    transport.mockResolvedValueOnce(Response.json({ userId: '1001', progress: updated, transaction: receipt }))
  })
  tap('open-promotion')
  tap('forge-wheel')
  tap('forge-spin')
  await vi.waitFor(() => expect(root.querySelector('.paint-reward-card[data-paint-color=gold]')).not.toBeNull())
  tap('dismiss-paint-reward')
  expect(root.querySelector('.forge-wheel-view')).toBeTruthy()
  expect(root.querySelector('[data-action="forge-auto"]')?.textContent).toContain('Auto')
  document.body.append(root)
  onTestFinished(() => root.remove())
  tap('forge-auto')
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(3), { timeout: 3000 })
  await vi.waitFor(() => expect(root.querySelector('.paint-reward-reveal[data-instant=true]')).not.toBeNull())
  expect(root.querySelector('.paint-reward-quantity')?.textContent).toBe('×2')
  expect(transport.mock.calls.map(call => JSON.parse(String(call[1]?.body)))).toEqual(slots)
  tap('dismiss-paint-reward')
  expect(root.querySelector('.forge-road')).toBeTruthy()
  expect(root.querySelector('.forge-wheel-view')).toBeNull()
  expect(root.querySelectorAll('[data-reward-state=won] [data-paint-color]')).toHaveLength(3)
  tap('close-dialog')
  expect(controller.snapshot().overlay.type).toBe('none')
  expect(controller.snapshot().quests?.ledger.inventory.gold).toBe(3)
})

it('keeps newly earned season cards in the pass until the player opens one', async () => {
  const { root, controller, cloud, tap } = await fixture(FORGE_PASS.startsAt)
  tap('open-promotion')
  const account = requireFixture(cloud.snapshot())
  const ownedOutfits = [winterCardOutfit('blue', 'Legendary'), winterCardOutfit('green', 'Common')]
  const forgePass = { seasonId: FORGE_PASS.id, days: Array.from({ length: 5 }, (_, i) => ledger.daily.id + i), spins: [] }
  vi.spyOn(cloud, 'snapshot').mockReturnValue({
    ...account, progress: { ...requireFixture(account.progress), ownedOutfits, forgePass },
  })
  controller.connectivityChanged(false)
  expect(controller.snapshot().overlay.type).toBe('forge-pass')
  expect(root.querySelector('.racer-reveal')).toBeNull()
  tap('close-dialog')
  expect(controller.snapshot().overlay.type).toBe('none')
  expect(root.querySelector('.racer-reveal')).toBeNull()
  tap('open-forge-pass')
  tap('forge-card-4')
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('false')
  expect(root.querySelector('.racer-reveal[data-celebration-layout=true]')).not.toBeNull()
  tap('racer-reveal-flip')
  tap('close-dialog')
  expect(root.querySelector('.forge-road')).not.toBeNull()
  tap('forge-card-5')
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('false')
})

it('blocks a stale wheel before sending a draw when featured odds change', async () => {
  const { root, controller, cloud, tap, transport } = await fixture(FORGE_PASS.startsAt)
  tap('open-promotion')
  tap('forge-wheel')
  const account = requireFixture(cloud.snapshot())
  vi.spyOn(cloud, 'snapshot').mockReturnValue({
    ...account, progress: { ...requireFixture(account.progress), featuredPaintCar: 'green' },
  })
  transport.mockClear()
  tap('forge-spin')
  await vi.waitFor(() => expect(root.textContent).toContain('Wheel odds have changed'))
  expect(transport).not.toHaveBeenCalled()
  rewardBackControl(root)?.click()
  expect(controller.snapshot().overlay.type).toBe('forge-pass')
})
