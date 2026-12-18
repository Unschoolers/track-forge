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
