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

it('keeps every unlocked Green body but rejects multiple equipped bodies, including the Sleigh', () => {
  const base = { ledger: newQuestLedger(0), ownedOutfits: [], revision: 1, legacyImported: false }
  const progress = { ...base, sleighSkin: 'equipped', monsterTruckSkin: 'owned', vintageSkin: 'equipped' }
  expect(decodeProgress(progress)).toMatchObject({ sleighSkin: 'equipped', monsterTruckSkin: 'owned', vintageSkin: 'equipped' })
  expect(decodeProgress({ ...progress, sleighSkin: 'preview' })).toBeUndefined()
  expect(decodeProgress({ ...progress, monsterTruckSkin: 'equipped' })).toBeUndefined()
  const studioSkins = { [studioSkinId('green:trail', 'a'.repeat(64))]: 'equipped' }
  expect(decodeProgress({ ...progress, studioSkins })).toBeUndefined()
})
