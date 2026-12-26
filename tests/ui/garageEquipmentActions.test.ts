import { expect, it, vi } from 'vitest'
import type { CloudAccount, CloudProgress, CloudProgressPort } from '@/application/progression/cloudProgress'
import { ShopConflict } from '@/application/progression/shopClient'
import { newQuestLedger } from '@/domain/progression/quests'
import type { ShopCommand, ShopReceipt } from '@/domain/progression/shopCommand'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import type { ShopEquipment, ShopWallet } from '@/domain/progression/shopWallet'
import { type GarageEquipmentChange, garageEquipmentActions } from '@/ui/garageEquipmentActions'

const blue: ShopEquipment = { finish: 'metallic', neon: 'silver', lightTrails: 'gold' }
const red: ShopEquipment = { finish: 'chrome' }
const wallet: ShopWallet = { coins: 50, owned: [
  { car: 'blue', item: 'metallic' }, { car: 'blue', item: 'neon' }, { car: 'blue', item: 'lightTrails' },
  { car: 'blue', item: 'smoke' }, { car: 'red', item: 'chrome' },
], equipped: { blue, red } }
const initial: CloudProgress = {
  ledger: { ...newQuestLedger(0), paintGarage: { blue: { owned: ['silver'], equipped: 'silver' }, red: { owned: ['gold'], equipped: 'gold' } } },
  equippedOutfits: {}, ownedOutfits: [], revision: 3, legacyImported: true, shop: wallet,
}

function receipt(command: ShopCommand): ShopReceipt {
  return { command, operationId: command.operationId, timestamp: 120, credited: 0, spent: 0, balance: wallet.coins }
}

function fixture() {
  let epoch = 1
  let account: CloudAccount | undefined = { userId: 'guest', accountKind: 'guest', progress: initial }
  let server = initial
  const recover = vi.fn(async (): Promise<ShopReceipt | null> => null)
  const submit = vi.fn(async (command: ShopCommand) => {
    if (command.kind !== 'equip' || !server.shop) throw new Error('Expected an equip command with an inventory.')
    server = { ...server, revision: server.revision + 1, shop: {
      ...server.shop, equipped: { ...server.shop.equipped, [command.car]: command.equipment },
    } }
    return receipt(command)
  })
  const refresh = vi.fn(async (_signal?: AbortSignal, _allowCredentialRequest?: boolean) => {
    if (!account) throw new Error('Account unavailable.')
    account = { ...account, progress: server }
    return account
  })
  const cloud: CloudProgressPort = {
    shop: { getConfig: async () => DEFAULT_SHOP_CONFIG, submit, recover },
    snapshot: () => account, accountEpoch: () => epoch, refresh,
    signIn: vi.fn(), initialize: vi.fn(), equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(),
  }
  const lifetime = new AbortController()
  const { equip } = garageEquipmentActions(cloud, lifetime.signal)
  if (!equip) throw new Error('Expected equipment action for the signed-in guest.')
  return { cloud, equip, lifetime, recover, refresh, submit,
    setServer: (next: CloudProgress) => { server = next },
    signOut: () => { account = undefined },
    reconnect: () => { epoch++ },
  }
}

it('uses the recovered revision and preserves other slots and cars when equipping a color', async () => {
  const { equip, lifetime, recover, refresh, setServer, submit } = fixture()
  const latestBlue = { ...blue, smoke: 'gold' } as const
  setServer({ ...initial, revision: 4, shop: { ...wallet, equipped: { blue: latestBlue, red } } })
  recover.mockResolvedValueOnce(receipt({ kind: 'equip', operationId: 'recovered', expectedRevision: 3, car: 'blue', equipment: latestBlue }))
  const equipment = { ...latestBlue, neon: 'gold' }

  await expect(equip('blue', { effect: 'neon', color: 'gold' })).resolves.toEqual({ ...wallet, equipped: { blue: equipment, red } })
  expect(submit).toHaveBeenCalledExactlyOnceWith({ kind: 'equip', operationId: expect.any(String), expectedRevision: 4, car: 'blue', equipment })
  expect(recover).toHaveBeenCalledOnce()
  expect(refresh.mock.calls).toEqual([[lifetime.signal, false], [lifetime.signal, false]])
  expect(wallet.equipped.blue).toEqual({ finish: 'metallic', neon: 'silver', lightTrails: 'gold' })
})

it.each<{ change: GarageEquipmentChange; equipment: ShopEquipment }>([
  { change: { effect: 'neon', color: undefined }, equipment: { finish: 'metallic', lightTrails: 'gold' } },
  { change: { finish: undefined }, equipment: { neon: 'silver', lightTrails: 'gold' } },
])('omits an unequipped slot from the command and keeps other selections', async ({ change, equipment }) => {
  const { equip, refresh, submit } = fixture()
  await equip('blue', change)
  const command = submit.mock.calls[0]?.[0]
  expect(command?.expectedRevision).toBe(3)
  expect(command?.kind === 'equip' && command.equipment).toStrictEqual(equipment)
  expect(refresh).toHaveBeenCalledOnce()
  expect(refresh.mock.invocationCallOrder[0]).toBeGreaterThan(submit.mock.invocationCallOrder[0] ?? Infinity)
})

it('returns the refreshed wallet when a pending receipt already saved the requested choice', async () => {
  const { equip, recover, setServer, submit } = fixture()
  const equipment = { ...blue, neon: 'gold' } as const
  const committed = { ...wallet, equipped: { blue: equipment, red } }
  recover.mockImplementationOnce(async () => {
    setServer({ ...initial, revision: 4, shop: committed })
    return receipt({ kind: 'equip', operationId: 'recovered', expectedRevision: 3, car: 'blue', equipment })
  })

  await expect(equip('blue', { effect: 'neon', color: 'gold' })).resolves.toEqual(committed)
  expect(submit).not.toHaveBeenCalled()
})

it('refreshes the wallet after an equipment conflict and requires another confirmation', async () => {
  const { equip, refresh, submit } = fixture()
  submit.mockRejectedValueOnce(new ShopConflict('Revision changed'))

  await expect(equip('blue', { finish: undefined })).rejects.toThrow('Your saved equipment changed.')
  expect(refresh).toHaveBeenCalledOnce()
  expect(submit).toHaveBeenCalledOnce()
})

it('checks the account epoch again after recovery before refreshing or sending a write', async () => {
  const { equip, recover, reconnect, refresh, submit } = fixture()
  recover.mockImplementationOnce(async () => { reconnect(); return null })

  await expect(equip('blue', { finish: undefined })).rejects.toThrow('Reconnect and reopen the Garage')
  expect(refresh).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

it('stops after a closed Garage when an inventory refresh was in flight', async () => {
  const { cloud, equip, lifetime, recover, refresh, submit } = fixture()
  recover.mockResolvedValueOnce(receipt({ kind: 'equip', operationId: 'recovered', expectedRevision: 2, car: 'blue', equipment: blue }))
  const active = cloud.snapshot()
  if (!active) throw new Error('Expected the signed-in guest.')
  refresh.mockImplementationOnce(async () => { lifetime.abort(); return active })

  await expect(equip('blue', { finish: undefined })).rejects.toMatchObject({ name: 'AbortError' })
  expect(submit).not.toHaveBeenCalled()
})

it('reports a confirmed save when the following inventory read returns a stale revision', async () => {
  const { cloud, equip, submit } = fixture()
  submit.mockImplementationOnce(async command => receipt(command))

  await expect(equip('blue', { finish: undefined })).rejects.toThrow('Appearance saved.')
  expect(cloud.snapshot()?.progress).toBe(initial)
})

it('requires a wallet from the refreshed inventory before submitting an equipment write', async () => {
  const { equip, recover, setServer, submit } = fixture()
  recover.mockResolvedValueOnce(receipt({ kind: 'equip', operationId: 'recovered', expectedRevision: 2, car: 'blue', equipment: blue }))
  setServer({ ledger: initial.ledger, equippedOutfits: {}, ownedOutfits: [], revision: 3, legacyImported: true })

  await expect(equip('blue', { finish: undefined })).rejects.toThrow('Could not load your latest equipment.')
  expect(submit).not.toHaveBeenCalled()
})

it.each<{ change: GarageEquipmentChange; message: string }>([
  { change: { effect: 'streaks', color: 'gold' }, message: 'Unlock this item for this car' },
  { change: { effect: 'neon', color: 'cyan' }, message: 'Unlock this paint color' },
  { change: { finish: 'chrome' }, message: 'Unlock this item for this car' },
])('requires the selected item and paint to be unlocked before equipping $change', async ({ change, message }) => {
  const { equip, submit } = fixture()
  await expect(equip('blue', change)).rejects.toThrow(message)
  expect(submit).not.toHaveBeenCalled()
})

it('provides an action only when a shop and live account are available', () => {
  const { cloud, signOut, lifetime } = fixture()
  expect(garageEquipmentActions(undefined, lifetime.signal).equip).toBeUndefined()
  signOut()
  expect(garageEquipmentActions(cloud, lifetime.signal).equip).toBeUndefined()
})
