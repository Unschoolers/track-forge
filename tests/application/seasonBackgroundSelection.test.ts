import { expect, it, vi } from 'vitest'
import { CloudProgressClient, type CloudAccount, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { decodeAccountResponse, decodeProgress } from '@/application/progression/cloudProgressWire'
import type { AppSnapshot } from '@/application/appState'
import { newQuestLedger } from '@/domain/progression/quests'
import { winterSeason } from '@/domain/progression/seasonDefinition'

const award = { seasonId: winterSeason.id, title: 'Winter Legends', artwork: 'winter', acquiredAt: 100 }
const base = () => ({ ledger: newQuestLedger(0), ownedOutfits: [], revision: 1, legacyImported: false })
const owner = `guest_${'a'.repeat(32)}`

function account(selectedBackgroundSeasonId: string | null = null): CloudAccount {
  const progress = decodeProgress({ ...base(), backgroundAwards: [award], selectedBackgroundSeasonId })
  if (!progress) throw new Error('Invalid test progress.')
  return { userId: owner, accountKind: 'guest', progress }
}

function coordinator(cloud: CloudProgressPort) {
  return new CloudGameCoordinator({
    cloudProgress: cloud, cloudActivityQueue: undefined, cloudRewardQueue: undefined, personalSync: undefined,
    isOnline: () => true, now: () => 0,
    snapshot: () => ({ mode: 'editor' }) as AppSnapshot,
    update: vi.fn(), isDestroyed: () => false,
    librarySnapshot: () => ({ tracks: [], scoresByTrack: {} }) as Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>,
  })
}

it('accepts legacy inventory and validates awards and their selected ownership together', () => {
  expect(decodeProgress(base())?.backgroundAwards).toBeUndefined()
  expect(account(winterSeason.id).progress).toMatchObject({ backgroundAwards: [award], selectedBackgroundSeasonId: winterSeason.id })
  expect(decodeProgress({ ...base(), backgroundAwards: [award, award] })).toBeUndefined()
  expect(decodeProgress({ ...base(), backgroundAwards: [{ ...award, artwork: 'https://example.com' }] })).toBeUndefined()
  expect(decodeProgress({ ...base(), selectedBackgroundSeasonId: winterSeason.id })).toBeUndefined()
  expect(decodeProgress({ ...base(), backgroundAwards: [award], selectedBackgroundSeasonId: 'unowned' })).toBeUndefined()
})

it('requires the server to confirm both selection and reset', async () => {
  const response = () => Response.json({ userId: owner, accountKind: 'guest', progress: { ...base(), backgroundAwards: [award] } })
  const body = { seasonId: null, expectedRevision: 1 }
  await expect(decodeAccountResponse(response(), 'season-background', () => owner, body)).rejects.toThrow('not confirmed')
  const confirmed = Response.json({ userId: owner, accountKind: 'guest', progress: { ...base(), backgroundAwards: [award], selectedBackgroundSeasonId: null } })
  await expect(decodeAccountResponse(confirmed, 'season-background', () => owner, body)).resolves.toMatchObject({ progress: { selectedBackgroundSeasonId: null } })
})

it('sends a revision-bound guest selection and retains the confirmed response', async () => {
  const response = (selection: string | null, revision: number) => Response.json({
    userId: owner, accountKind: 'guest', progress: { ...base(), revision, backgroundAwards: [award], selectedBackgroundSeasonId: selection },
  })
  const transport = vi.fn<typeof fetch>(async () => response(null, 1))
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'guest-token', clearCredentialState: async () => undefined,
  }, transport)
  await client.signIn()
  transport.mockResolvedValueOnce(response(winterSeason.id, 2))
  await expect(client.equipSeasonBackground(winterSeason.id)).resolves.toMatchObject({ progress: { selectedBackgroundSeasonId: winterSeason.id } })
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/season-background',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ seasonId: winterSeason.id, expectedRevision: 1 }) }))
})

it('projects the current account only and rejects an unowned selection without sending it', async () => {
  const equipSeasonBackground = vi.fn(async () => account(winterSeason.id))
  const cloud = { snapshot: () => account(), accountEpoch: () => 1, equipSeasonBackground } as unknown as CloudProgressPort
  const game = coordinator(cloud)
  expect(game.gameplayQuests()).toMatchObject({ backgroundAwards: [award], selectedBackgroundSeasonId: null })
  await expect(game.selectSeasonBackground('unowned')).rejects.toThrow('unavailable')
  expect(equipSeasonBackground).not.toHaveBeenCalled()
  await expect(game.selectSeasonBackground(winterSeason.id)).resolves.toBeUndefined()
  expect(equipSeasonBackground).toHaveBeenCalledWith(winterSeason.id)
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
  const pending = game.selectSeasonBackground(winterSeason.id)
  current = { ...account(), userId: 'other' }
  epoch++
  if (!deferred.finish) throw new Error('Save did not start.')
  deferred.finish(account(winterSeason.id))
  await expect(pending).rejects.toThrow('not confirmed')
  expect(game.gameplayQuests()?.selectedBackgroundSeasonId).toBeNull()
})

it('surfaces failed saves and allows a deliberate retry', async () => {
  const equipSeasonBackground = vi.fn<NonNullable<CloudProgressPort['equipSeasonBackground']>>()
    .mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValueOnce(account(winterSeason.id))
  const cloud = { snapshot: () => account(), accountEpoch: () => 1, equipSeasonBackground } as unknown as CloudProgressPort
  const game = coordinator(cloud)
  await expect(game.selectSeasonBackground(winterSeason.id)).rejects.toThrow('Network unavailable')
  await expect(game.selectSeasonBackground(winterSeason.id)).resolves.toBeUndefined()
})
