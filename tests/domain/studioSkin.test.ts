import { expect, it } from 'vitest'
import { equippedVehicleSkin, parseStudioSkinId, studioSkinId } from '@/domain/progression/vehicleSkins'
import { validCupReward } from '@/domain/race/weeklyEvents'
import { decodeGhostAppearance } from '@/domain/race/ghostAppearance'

const revision = 'a'.repeat(64)
const skinId = studioSkinId('red:phoenix', revision)

it('pins vehicle rewards and ghost appearance to a single car and revision', () => {
  expect(parseStudioSkinId(skinId)).toEqual({ car: 'red', id: 'red:phoenix', revision })
  const reward = { skinId, topRank: 3 }
  expect(validCupReward(reward, 'red')).toBe(true)
  expect(validCupReward(reward, 'blue')).toBe(false)
  expect(validCupReward({ ...reward, topRank: 4 }, 'red')).toBe(false)
  const look = { paint: 'gold', skin: skinId }
  expect(decodeGhostAppearance(look, 'red')).toEqual(look)
  expect(decodeGhostAppearance(look, 'green')).toBeUndefined()
  expect(equippedVehicleSkin({ studioSkins: { [skinId]: 'equipped' } }, 'red')).toBe(skinId)
})

it('rejects bare catalog names, invalid cars, oversized ids and truncated revisions', () => {
  for (const id of ['red:phoenix', `red:phoenix@${revision}`, skinId.slice(0, -1), skinId.replace('red', 'black'), skinId.replace('phoenix', 'x'.repeat(77))]) {
    expect(validCupReward({ skinId: id, topRank: 1 }, 'red')).toBe(false)
  }
})
