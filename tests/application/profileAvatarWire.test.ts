import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { expect, it } from 'vitest'
import { decodeProgress } from '@/application/progression/cloudProgressWire'
import { newQuestLedger } from '@/domain/progression/quests'

it('decodes legacy, starter and explicit none while rejecting invalid profile selections', () => {
  const base = { ledger: newQuestLedger(Date.UTC(2026, 10, 30)), ownedOutfits: [], equippedOutfits: {}, revision: 1, legacyImported: false }
  expect(decodeProgress(base)?.profileAvatarId).toBeUndefined()
  expect(decodeProgress({ ...base, profileAvatarId: null })?.profileAvatarId).toBeNull()
  expect(decodeProgress({ ...base, profileAvatarId: 'starter:rebel' })?.profileAvatarId).toBe('starter:rebel')
  expect(decodeProgress({ ...base, profileAvatarId: 'blue:s1-common' })).toBeUndefined()
  expect(decodeProgress({ ...base, profileAvatarId: 42 })).toBeUndefined()
})

it('round trips an owned revealed custom racer and rejects a forged or hidden selection', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  const card = { week: PODIUM_CUP_START, car: 'red', rank: 1, entrants: 10, revealed: true, cupRevision: 'c'.repeat(64), racerReward }
  const progress = { ledger: newQuestLedger(Date.UTC(2026, 10, 30)), ownedOutfits: ['blue:racer-nova-l'], revision: 1, legacyImported: false, racerCards: [card], profileAvatarId: 'racer:nova' }
  expect(decodeProgress(progress)).toMatchObject({ racerCards: [card], profileAvatarId: 'racer:nova' })
  expect(decodeProgress({ ...progress, ownedOutfits: [] })).toBeUndefined()
  expect(decodeProgress({ ...progress, racerCards: [{ ...card, revealed: false }] })).toBeUndefined()
})

it('round trips a revealed variant and rejects selection before reveal', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'base', revision: 'b'.repeat(64) }, avatarVariants: { Rare: { id: 'rare', revision: 'c'.repeat(64) } } }
  const card = { week: PODIUM_CUP_START, car: 'red', rank: 4, entrants: 16, revealed: true, cupRevision: 'd'.repeat(64), racerReward }
  const progress = { ledger: newQuestLedger(Date.UTC(2026, 10, 30)), ownedOutfits: ['blue:racer-nova-r'], revision: 1, legacyImported: false, racerCards: [card], profileAvatarId: 'racer:nova:rare' }
  expect(decodeProgress(progress)).toMatchObject({ profileAvatarId: 'racer:nova:rare', racerCards: [card] })
  expect(decodeProgress({ ...progress, racerCards: [{ ...card, revealed: false }] })).toBeUndefined()
})
