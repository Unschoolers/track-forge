import { VEHICLE_SKIN_SLOTS } from '../../../../src/domain/progression/vehicleSkins.js'
import { grantVehicleSkin } from './progress.js'
import { cosmeticGiftStore } from './cosmeticGiftStore.js'
import { requireVehicleGiftRelease } from './vehicleGiftRelease.js'
import { createVehicleGift, decodeVehicleGiftRequest, validateVehicleGift,
  type VehicleGiftRecord, type VehicleGiftRequest } from './vehicleGiftRecord.js'

const store = cosmeticGiftStore<VehicleGiftRequest, VehicleGiftRecord>({
  kind: 'vehicle-gift',
  decode: decodeVehicleGiftRequest,
  validate: validateVehicleGift,
  async authorize(config, userId, request, now) {
    const revision = await requireVehicleGiftRelease(config, request.skinId, request.releaseWeek, now)
    return createVehicleGift(userId, request, revision, now)
  },
  matches: (saved, request) => saved.skinId === request.skinId && saved.releaseWeek === request.releaseWeek,
  owns: (current, gift) => Boolean(current[VEHICLE_SKIN_SLOTS[gift.skinId].field]),
  grant(current, gift) {
    const field = VEHICLE_SKIN_SLOTS[gift.skinId].field
    const next = grantVehicleSkin(current, gift.skinId)
    return next === current ? [] : [{ op: 'set', path: `/${field}`, value: next[field] }]
  },
})

export const readVehicleGift = store.read
export const issueVehicleGift = store.issue
export const claimVehicleGift = store.claim
export const revokeVehicleGift = store.revoke
