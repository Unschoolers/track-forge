import type { PartyMode } from '@/domain/party/rules'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import type { RaceVehicleLayers } from './raceVehicleLayers'
import { transformVehicleLights, vehicleScaleOnPath, type VehicleLightBuffer } from './vehicleRenderer'

/** Vehicle beams, fixtures and wet-road reflections share one switch. Environment lamps are separate. */
export function enableVehicleLights(night: boolean, mode: PartyMode | undefined): boolean {
  return night && mode !== 'hide'
}

type Blocker = { x: number; y: number; angle: number; halfLength: number; halfWidth: number }

/** Borrowed until the next render. Trails and previews keep independent transforms. */
export class RaceLightFrame {
  readonly lights: VehicleLightBuffer[] = []
  readonly blockers: Blocker[] = []
  playerIndex = -1

  update(path: RoadPath, layers: RaceVehicleLayers, skin: VehicleSkinId | undefined, occlusion: boolean): void {
    this.playerIndex = -1
    let count = 0
    for (const vehicle of layers.visible) {
      if (vehicle.player) this.playerIndex = count
      this.lights[count] = transformVehicleLights(vehicle.car, vehicle, vehicle.braking,
        vehicleScaleOnPath(vehicle, path), { skin: vehicle.player ? skin : undefined, buffer: this.lights[count] })
      count++
    }
    this.lights.length = count
    this.blockers.length = occlusion ? this.updateBlockers(path, layers) : 0
  }

  private updateBlockers(path: RoadPath, layers: RaceVehicleLayers): number {
    const player = layers.visible[this.playerIndex]
    if (!player) return 0
    let count = 0
    for (const vehicle of layers.playerLayer) {
      if (vehicle.player || !(Math.abs(vehicle.z - player.z) < 8)) continue
      const bounds = vehicleBitmapBounds(vehicle.car)
      const scale = vehicleScaleOnPath(vehicle, path)
      const offset = (bounds.x + bounds.width / 2) * scale.x
      const blocker = this.blockers[count] ?? { x: 0, y: 0, angle: 0, halfLength: 0, halfWidth: 0 }
      this.blockers[count] = blocker
      blocker.x = vehicle.x + Math.cos(vehicle.angle) * offset
      blocker.y = vehicle.y + Math.sin(vehicle.angle) * offset
      blocker.angle = vehicle.angle
      blocker.halfLength = bounds.width * scale.x / 2
      blocker.halfWidth = bounds.height * scale.y / 2
      count++
    }
    return count
  }
}
