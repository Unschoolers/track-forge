import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { isVehicleAboveStructures } from '@/domain/race/trackContext'
import type { RoadPath } from '@/domain/track/pathBuilder'

/** One classification per presentation pose, shared by paint, trails and headlights. */
export class RaceVehicleLayers {
  readonly visible: RaceVehicle[] = []
  readonly lower: RaceVehicle[] = []
  readonly upper: RaceVehicle[] = []
  player: RaceVehicle | undefined
  playerRaised = false
  private path: RoadPath | undefined
  private surfaceOnly = false

  update({ path, vehicles }: Pick<RaceState, 'path' | 'vehicles'>): void {
    if (this.path !== path) {
      // A rematch or reversal can replace the immutable presentation path.
      this.surfaceOnly = !path.splits?.length && path.points.every(point => point.structure === 'surface')
      this.path = path
    }
    this.visible.length = 0
    this.lower.length = 0
    this.upper.length = 0
    this.player = undefined
    for (const vehicle of vehicles) {
      if (!vehicle.player && vehicle.finishedAt !== null) continue
      this.visible.push(vehicle)
      if (vehicle.player) this.player = vehicle
      else this.add(vehicle, path)
    }
    // Keep race order for shadows and lights. Paint the player last on its own deck.
    this.playerRaised = this.player ? this.add(this.player, path) : false
  }

  get playerLayer(): readonly RaceVehicle[] {
    return this.playerRaised ? this.upper : this.lower
  }

  private add(vehicle: RaceVehicle, path: RoadPath): boolean {
    // A car at or below bare terrain cannot be on an elevated deck here.
    // Keep the canonical support and clearance rules for every other pose.
    const onTerrain = this.surfaceOnly && vehicle.z <= path.terrainSurface.heightAt(vehicle)
    const raised = !onTerrain && isVehicleAboveStructures(vehicle, path)
    const layer = raised ? this.upper : this.lower
    layer.push(vehicle)
    return raised
  }
}
