import { expect, it } from 'vitest'
import { decodeProgress } from '@/application/progression/cloudProgressWire'
import { newQuestLedger } from '@/domain/progression/quests'
import { studioSkinId } from '@/domain/progression/vehicleSkinId'

it('keeps exact Studio revisions and rejects malformed ownership or competing equipped skins', () => {
  const base = { ledger: newQuestLedger(Date.UTC(2026, 10, 30)), ownedOutfits: [], revision: 1, legacyImported: false }
  const first = studioSkinId('green:trail', 'a'.repeat(64))
  const second = studioSkinId('green:trail', 'b'.repeat(64))
  const studioSkins = { [first]: 'equipped', [second]: 'owned' }
  expect(decodeProgress({ ...base, studioSkins })?.studioSkins).toEqual(studioSkins)
  expect(decodeProgress({ ...base, studioSkins, monsterTruckSkin: 'equipped' })).toBeUndefined()
  for (const invalid of [null, [], { 'green:trail': 'owned' }, { [first]: 'new' }, { ...studioSkins, [second]: 'equipped' }]) {
    expect(decodeProgress({ ...base, studioSkins: invalid })).toBeUndefined()
  }
})
