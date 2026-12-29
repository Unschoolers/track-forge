import { drawBed, drawDesk, drawFort, drawLaundry } from './furniture'
import { drawBrickCity, drawGrandstand, drawStation } from './toyLandmarks'

export const ROOM_LANDMARKS = {
  'wash-station': drawLaundry,
  'blanket-fort': drawFort,
  'brick-tower': drawBrickCity,
  'art-pad': drawDesk,
  'toy-depot': drawStation,
  'bed-frame': drawBed,
  'toy-stand': drawGrandstand,
} as const

export type RoomLandmark = keyof typeof ROOM_LANDMARKS

export function isRoomLandmark(feature: string): feature is RoomLandmark {
  return Object.hasOwn(ROOM_LANDMARKS, feature)
}
