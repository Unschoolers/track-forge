import { expect, it } from 'vitest'
import { MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, STOCK_GREEN_VEHICLE_ID, matchesVehicleSkin, studioSkinId } from '../../../../src/domain/progression/vehicleSkins.js'
import { validCupReward, WEEKLY_CUP_START } from '../../../../src/domain/race/weeklyEvents.js'
import { decodeVehicleGiftRequest } from '../../src/progression/vehicleGiftRecord.js'
import { createProgress, equipOutfit, grantVehicleSkin, publicProgress } from '../../src/progression/progress.js'

it('allows Green to switch between Sleigh, Monster Truck and stock only after owning each skin', () => {
  const player = createProgress('sleigh-owner', Date.UTC(2026, 11, 20))
  const select = { car: 'green', outfitId: SLEIGH_SKIN_ID }
  const truck = { car: 'green', outfitId: MONSTER_TRUCK_SKIN_ID }
  expect(() => equipOutfit(player, select)).toThrow('not owned')
  const owned = grantVehicleSkin(equipOutfit(grantVehicleSkin(player, MONSTER_TRUCK_SKIN_ID), truck), SLEIGH_SKIN_ID)
  expect(() => equipOutfit(owned, { ...select, car: 'yellow' })).toThrow('not owned')
  const equipped = equipOutfit(owned, select)
  expect(publicProgress(equipped)).toMatchObject({ monsterTruckSkin: 'owned', sleighSkin: 'equipped' })
  expect(grantVehicleSkin(equipped, SLEIGH_SKIN_ID)).toBe(equipped)
  expect(equipOutfit(equipped, truck)).toMatchObject({ monsterTruckSkin: 'equipped', sleighSkin: 'owned' })
  expect(equipOutfit(equipped, { ...select, outfitId: STOCK_GREEN_VEHICLE_ID })).toMatchObject({ monsterTruckSkin: 'owned', sleighSkin: 'owned' })
})

it('reserves the Sleigh for the pass while allowing it in gameplay and replays', () => {
  expect(matchesVehicleSkin(SLEIGH_SKIN_ID, 'green')).toBe(true)
  expect(validCupReward({ skinId: SLEIGH_SKIN_ID, topRank: 1 }, 'green')).toBe(false)
  expect(validCupReward({ skinId: studioSkinId(SLEIGH_SKIN_ID, 'a'.repeat(64)), topRank: 1 }, 'green')).toBe(false)
  const request = { key: 'a'.repeat(32), releaseWeek: WEEKLY_CUP_START, skinId: MONSTER_TRUCK_SKIN_ID }
  expect(decodeVehicleGiftRequest(request)).toEqual(request)
  expect(() => decodeVehicleGiftRequest({ ...request, skinId: SLEIGH_SKIN_ID })).toThrow('Invalid vehicle gift')
})
