import { loadStudioSkin } from '@/application/progression/loadStudioSkin'
import type { CarId } from '@/domain/carId'
import { isStudioSkinId, type StudioSkinId, type VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import { vehicleSkinDefinition } from '@/domain/progression/vehicleSkins'
import { vehicleSkinUrl, studioVehicleArt } from '@/presentation/vehicleBitmapArt'

export function needsStudioArt(car: CarId, skin: VehicleSkinId | undefined): skin is StudioSkinId {
  return isStudioSkinId(skin) && !studioVehicleArt(car, skin)
}

/** Render immediately from the bundled or cached art, then refresh only this control. */
export function bindVehicleSkin(id: VehicleSkinId, image: HTMLImageElement, update: (name: string) => void): void {
  const render = () => {
    const { car, label } = vehicleSkinDefinition(id)
    image.src = vehicleSkinUrl(car, id)
    update(label)
  }
  render()
  if (needsStudioArt(vehicleSkinDefinition(id).car, id)) {
    void loadStudioSkin(id).then(render, () => {
      image.hidden = true
      image.alt = 'Skin preview unavailable'
    })
  }
}
