import { expect, it, vi } from 'vitest'
import { CloudProgressClient, type CloudAccount, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { decodeAccountResponse, decodeProgress } from '@/application/progression/cloudProgressWire'
import type { AppSnapshot } from '@/application/appState'
import { newQuestLedger } from '@/domain/progression/quests'
import { winterSeason } from '@/domain/progression/seasonDefinition'

const award = { id: 'theme:winter', seasonId: winterSeason.id, title: 'Winter Legends', artwork: 'winter', acquiredAt: 100 }
const base = () => ({ ledger: newQuestLedger(0), ownedOutfits: [], revision: 1, legacyImported: false })
const owner = `guest_${'a'.repeat(32)}`

function account(selectedBackgroundId: string | null = null): CloudAccount {
  const progress = decodeProgress({ ...base(), backgroundAwards: [award], selectedBackgroundId })
  if (!progress) throw new Error('Invalid test progress.')
  return { userId: owner, accountKind: 'guest', progress }
}

function coordinator(cloud: CloudProgressPort, online = true) {
  return new CloudGameCoordinator({
    cloudProgress: cloud, cloudActivityQueue: undefined, cloudRewardQueue: undefined, personalSync: undefined,
    isOnline: () => online, now: () => 0,
    snapshot: () => ({ mode: 'editor', overlay: { type: 'none' } }) as AppSnapshot,
    update: vi.fn(), isDestroyed: () => false,
    librarySnapshot: () => ({ tracks: [], scoresByTrack: {} }) as Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>,
  })
}

it('accepts legacy inventory and validates awards and their selected ownership together', () => {
  expect(decodeProgress(base())?.backgroundAwards).toBeUndefined()
  expect(account(award.id).progress).toMatchObject({ backgroundAwards: [award], selectedBackgroundId: award.id })
  const second = { ...award, id: 'theme:blue', artwork: 'blue' }
  expect(decodeProgress({ ...base(), backgroundAwards: [award, second], selectedBackgroundId: second.id }))
    .toMatchObject({ backgroundAwards: [award, second], selectedBackgroundId: second.id })
  expect(decodeProgress({ ...base(), backgroundAwards: [award, award] })).toBeUndefined()
  expect(decodeProgress({ ...base(), backgroundAwards: [{ ...award, artwork: 'https://example.com' }] })).toBeUndefined()
  expect(decodeProgress({ ...base(), selectedBackgroundId: award.id })).toBeUndefined()
  expect(decodeProgress({ ...base(), backgroundAwards: [award], selectedBackgroundId: 'unowned' })).toBeUndefined()
})

it('requires the server to confirm both selection and reset', async () => {
  const response = () => Response.json({ userId: owner, accountKind: 'guest', progress: { ...base(), backgroundAwards: [award] } })
  const body = { backgroundId: null, expectedRevision: 1 }
  await expect(decodeAccountResponse(response(), 'season-background', () => owner, body)).rejects.toThrow('not confirmed')
  const confirmed = Response.json({ userId: owner, accountKind: 'guest', progress: { ...base(), backgroundAwards: [award], selectedBackgroundId: null } })
  await expect(decodeAccountResponse(confirmed, 'season-background', () => owner, body)).resolves.toMatchObject({ progress: { selectedBackgroundId: null } })
})

it('sends a revision-bound guest selection and retains the confirmed response', async () => {
  const response = (selection: string | null, revision: number) => Response.json({
    userId: owner, accountKind: 'guest', progress: { ...base(), revision, backgroundAwards: [award], selectedBackgroundId: selection },
  })
  const transport = vi.fn<typeof fetch>(async () => response(null, 1))
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'guest-token', clearCredentialState: async () => undefined,
  }, transport)
  await client.signIn()
  expect(transport).toHaveBeenNthCalledWith(1, 'https://game.example/api/trackforge/inventory?backgrounds=1', expect.anything())
  transport.mockResolvedValueOnce(response(award.id, 2))
  await expect(client.equipSeasonBackground(award.id)).resolves.toMatchObject({ progress: { selectedBackgroundId: award.id } })
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/season-background?backgrounds=1',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ backgroundId: award.id, expectedRevision: 1 }) }))
})

it('projects the current account only and rejects an unowned selection without sending it', async () => {
  const equipSeasonBackground = vi.fn(async () => account(award.id))
  const cloud = { snapshot: () => account(), accountEpoch: () => 1, equipSeasonBackground } as unknown as CloudProgressPort
  const game = coordinator(cloud)
  expect(game.gameplayQuests()).toMatchObject({ backgroundAwards: [award], selectedBackgroundId: null })
  await expect(game.selectSeasonBackground('unowned')).rejects.toThrow('unavailable')
  expect(equipSeasonBackground).not.toHaveBeenCalled()
  await expect(game.selectSeasonBackground(award.id)).resolves.toBeUndefined()
  expect(equipSeasonBackground).toHaveBeenCalledWith(award.id)
})

it('rejects a selection when the account changes during the save', async () => {
  let current = account()
  let epoch = 1
  const deferred: { finish?: (value: CloudAccount) => void } = {}
  const cloud = {
    snapshot: () => current, accountEpoch: () => epoch,
    equipSeasonBackground: () => new Promise<CloudAccount>(resolve => { deferred.finish = resolve }),
  } as unknown as CloudProgressPort
  const game = coordinator(cloud)
  const pending = game.selectSeasonBackground(award.id)
  current = { ...account(), userId: 'other' }
  epoch++
  if (!deferred.finish) throw new Error('Save did not start.')
  deferred.finish(account(award.id))
  await expect(pending).rejects.toThrow('Account changed')
  expect(game.gameplayQuests()?.selectedBackgroundId).toBeNull()
})

it('surfaces failed saves and allows a deliberate retry', async () => {
  const equipSeasonBackground = vi.fn<NonNullable<CloudProgressPort['equipSeasonBackground']>>()
    .mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValueOnce(account(award.id))
  const cloud = { snapshot: () => account(), accountEpoch: () => 1, equipSeasonBackground } as unknown as CloudProgressPort
  const game = coordinator(cloud)
  await expect(game.selectSeasonBackground(award.id)).rejects.toThrow('Network unavailable')
  await expect(game.selectSeasonBackground(award.id)).resolves.toBeUndefined()
})

it('retains confirmed appearance offline and clears it when the account is removed', () => {
  let current: CloudAccount | undefined = account(award.id)
  const cloud = { snapshot: () => current } as CloudProgressPort
  const game = coordinator(cloud, false)
  const state = game.attachQuestPresentation({ mode: 'editor', overlay: { type: 'none' } } as AppSnapshot)
  expect(state.selectedSeasonBackground).toEqual(award)
  expect(state.quests).toBeUndefined()
  current = undefined
  expect(game.attachQuestPresentation(state).selectedSeasonBackground).toBeUndefined()
})
