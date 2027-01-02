import { afterEach, expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { PlayerIdentityCoordinator } from '@/application/progression/playerIdentityCoordinator'
import type { AppSnapshot } from '@/application/appState'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { newQuestLedger } from '@/domain/progression/quests'
import { decodeAccountResponse } from '@/application/progression/cloudProgressWire'

const RUN = '12345678-1234-4123-8123-123456789abc'
const clients: CloudProgressClient[] = []

function response(revision: number, scoped = false) {
  return { userId: '1001', accountKind: 'registered', ownerPremium: true,
    ...(scoped ? { rehearsalAvailable: true, rehearsal: { runId: RUN, seasonId: FORGE_PASS.id, expiresAt: FORGE_PASS.startsAt } }
      : Date.now() < FORGE_PASS.startsAt ? { rehearsalAvailable: true } : {}),
    progress: { ledger: newQuestLedger(FORGE_PASS.startsAt), ownedOutfits: [],
      revision, legacyImported: false, ...(scoped ? { forgePassV2: { seasonId: FORGE_PASS.id, days: [], spins: [],
        rehearsal: { dailyDays: [], adminLevels: revision > 1 ? 1 : 0 } } } : {}) } }
}

function setup() {
  vi.useFakeTimers()
  vi.setSystemTime(FORGE_PASS.startsAt - 1000)
  const transport = vi.fn<typeof fetch>(async url => {
    const path = new URL(String(url)).pathname
    if (path.endsWith('/rehearsal/start')) return Response.json(response(1, true))
    if (path.endsWith('/advance')) return Response.json(response(2, true))
    if (path.endsWith('/close')) return Response.json(response(10))
    if (path.includes('/rehearsal/')) return Response.json(response(1, true))
    return Response.json(response(10))
  })
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'token', clearCredentialState: async () => undefined,
  }, transport)
  clients.push(client)
  return { client, transport }
}

afterEach(async () => {
  for (const client of clients.splice(0)) await client.signOut()
  vi.useRealTimers()
})

it('routes scoped mutations and reads privately, then restores the live account', async () => {
  const { client, transport } = setup()
  await client.signIn()
  const liveEpoch = client.accountEpoch()
  await expect(client.startSeasonRehearsal()).resolves.toMatchObject({ rehearsal: { runId: RUN }, ownerPremium: true })
  expect(client.accountEpoch()).toBeGreaterThan(liveEpoch)
  expect(client.rehearsalKey()).toBe(RUN)
  await client.refresh()
  expect(String(transport.mock.calls.at(-1)?.[0])).toBe(`https://game.example/api/trackforge/rehearsal/${RUN}/inventory?backgrounds=1`)
  await client.advanceSeasonRehearsal()
  expect(transport.mock.calls.at(-1)).toEqual([
    `https://game.example/api/trackforge/rehearsal/${RUN}/advance?backgrounds=1`,
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ expectedRevision: 1 }) }),
  ])
  const scopeEpoch = client.accountEpoch()
  await expect(client.closeSeasonRehearsal()).resolves.toMatchObject({ progress: { revision: 10 } })
  expect(client.rehearsalKey()).toBeUndefined()
  expect(client.accountEpoch()).toBeGreaterThan(scopeEpoch)
  expect(String(transport.mock.calls.at(-1)?.[0])).toBe(`https://game.example/api/trackforge/rehearsal/${RUN}/close?backgrounds=1`)
})

it('blocks unrelated mutations while scoped and never sends them to the live API', async () => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const count = transport.mock.calls.length
  await expect(client.requestAccountDeletion()).rejects.toThrow('unavailable during a season rehearsal')
  await expect(client.ensurePlayerName('Player')).rejects.toThrow('unavailable during a season rehearsal')
  await expect(client.reservePlayerName('Player')).rejects.toThrow('unavailable during a season rehearsal')
  await expect(client.reconcileRewards()).rejects.toThrow('unavailable during a season rehearsal')
  expect(transport).toHaveBeenCalledTimes(count)
})

it('fences an in-flight live response when the same account enters rehearsal', async () => {
  const { client, transport } = setup()
  await client.signIn()
  let finish!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = client.refresh().catch((error: unknown) => error)
  await client.startSeasonRehearsal()
  finish(Response.json(response(11)))
  expect(await pending).toBeInstanceOf(Error)
  expect(client.snapshot()?.rehearsal?.runId).toBe(RUN)
})

it('expires at launch and refreshes live inventory without replaying a scoped write', async () => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const epoch = client.accountEpoch()
  await vi.advanceTimersByTimeAsync(1000)
  expect(client.accountEpoch()).toBeGreaterThan(epoch)
  expect(client.rehearsalKey()).toBeUndefined()
  expect(client.snapshot()?.progress?.revision).toBe(10)
  expect(String(transport.mock.calls.at(-1)?.[0])).toBe('https://game.example/api/trackforge/inventory?backgrounds=1')
})

it('shares the live refresh when a device resumes after expiry before the timer fires', async () => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  transport.mockClear()
  vi.setSystemTime(FORGE_PASS.startsAt)
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 10 } })
  expect(transport).toHaveBeenCalledOnce()
  expect(String(transport.mock.calls[0]?.[0])).toBe('https://game.example/api/trackforge/inventory?backgrounds=1')
})

it('stops the live recovery read when the last scoped reader cancels', async () => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const reader = new AbortController()
  let started!: () => void
  const live = new Promise<void>(resolve => { started = resolve })
  let finish!: (response: Response) => void
  transport.mockResolvedValueOnce(new Response('', { status: 409 }))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; started() }))
  const refresh = client.refresh(reader.signal)
  await live
  const signal = transport.mock.calls.at(-1)?.[1]?.signal
  reader.abort(new Error('Closed'))
  finish(Response.json(response(10)))
  await expect(refresh).rejects.toThrow('Closed')
  expect(signal?.aborted).toBe(true)
})

it('rejects unverified rehearsal metadata and scoped responses on live routes', async () => {
  const { client, transport } = setup()
  await client.signIn()
  transport.mockResolvedValueOnce(Response.json({ ...response(1, true), ownerPremium: false }))
  await expect(client.startSeasonRehearsal()).rejects.toThrow('Invalid season rehearsal response')
  expect(client.rehearsalKey()).toBeUndefined()
  transport.mockResolvedValueOnce(Response.json(response(1, true)))
  await expect(client.refresh()).rejects.toThrow('Season rehearsal changed')
  expect(client.rehearsalKey()).toBeUndefined()
})

it.each([404, 409])('returns to live inventory when the server closes the run (%s)', async status => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const epoch = client.accountEpoch()
  const changed = vi.fn()
  const unsubscribe = client.subscribeRehearsal(changed)
  transport.mockResolvedValueOnce(new Response('', { status }))
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 10 } })
  expect(client.accountEpoch()).toBeGreaterThan(epoch)
  expect(client.rehearsalKey()).toBeUndefined()
  expect(changed).toHaveBeenCalledTimes(2)
  expect(String(transport.mock.calls.at(-2)?.[0])).toBe(`https://game.example/api/trackforge/rehearsal/${RUN}/inventory?backgrounds=1`)
  expect(String(transport.mock.calls.at(-1)?.[0])).toBe('https://game.example/api/trackforge/inventory?backgrounds=1')
  unsubscribe()
})

it('does not turn a mutation conflict into a live retry', async () => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const count = transport.mock.calls.length
  transport.mockResolvedValueOnce(new Response('', { status: 409 }))
  await expect(client.advanceSeasonRehearsal()).rejects.toThrow()
  expect(client.rehearsalKey()).toBe(RUN)
  expect(transport).toHaveBeenCalledTimes(count + 1)
})

it('rejects scoped inventory without rehearsal evidence', async () => {
  const scoped = response(1, true)
  const progress = { ...scoped.progress, forgePassV2: undefined }
  await expect(decodeAccountResponse(Response.json({ ...scoped, progress }), 'inventory', () => '1001'))
    .rejects.toThrow('Invalid cloud inventory response')
})

function identityFixture(client: CloudProgressClient) {
  let state = { preferences: { displayName: 'Racer QC' }, overlay: { type: 'none' }, notice: null } as unknown as AppSnapshot
  const identity = new PlayerIdentityCoordinator({
    cloudProgress: client, preferencesStore: { load: vi.fn(), save: vi.fn(() => true) },
    nearby: undefined, library: {} as never, createCreatorId: undefined, isOnline: () => true,
    snapshot: () => state, update: next => { state = next }, isDestroyed: () => false,
    cloudBusy: () => false, persistencePending: () => false, canRegister: () => true,
    cloudOwner: () => client.snapshot()?.userId, isEditorDirty: () => false, persist: vi.fn(),
    runCloudMutation: vi.fn(() => false),
  })
  return { identity, state: () => state, edit: () => {
    state = { ...state, overlay: { type: 'player-name', returnTo: { type: 'options', returnTo: 'home' } } }
  } }
}

it('defers automatic name registration until returning to the live account', async () => {
  const { client, transport } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const { identity, state } = identityFixture(client)
  const ensure = vi.spyOn(client, 'ensurePlayerName')
  identity.registerLocalPlayerName()
  await vi.advanceTimersByTimeAsync(0)
  expect(state().notice).toBeNull()
  expect(ensure).not.toHaveBeenCalled()
  await client.closeSeasonRehearsal()
  transport.mockResolvedValueOnce(Response.json({ name: 'Racer QC' }))
  identity.registerLocalPlayerName()
  await vi.advanceTimersByTimeAsync(0)
  identity.registerLocalPlayerName()
  expect(ensure).toHaveBeenCalledExactlyOnceWith('Racer QC')
  expect(String(transport.mock.calls.at(-1)?.[0])).toBe('https://game.example/api/trackforge/profile/name/ensure')
  expect(state().notice).toBeNull()
})

it('keeps an explicit rename draft and explains how to leave rehearsal before saving', async () => {
  const { client } = setup()
  await client.signIn()
  await client.startSeasonRehearsal()
  const { identity, edit, state } = identityFixture(client)
  const reserve = vi.spyOn(client, 'reservePlayerName')
  edit()
  identity.setPlayerName('New Racer')
  await vi.advanceTimersByTimeAsync(0)
  expect(state().overlay).toMatchObject({ type: 'player-name', draft: 'New Racer' })
  expect(state().notice).toMatch(/rehearsal/i)
  expect(state().preferences.displayName).toBe('Racer QC')
  expect(reserve).not.toHaveBeenCalled()
})
