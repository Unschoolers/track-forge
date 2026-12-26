import type { VehicleShadow } from '@/phaser/rendering/vehicleRenderer'

export class RecordingVehicleShadows {
  calls: { shadow: VehicleShadow; raised: boolean }[] = []
  private nextDrawStartsFrame = true

  draw(shadow: VehicleShadow, raised: boolean): void {
    if (this.nextDrawStartsFrame) {
      this.calls = []
      this.nextDrawStartsFrame = false
    }
    this.calls.push({ shadow, raised })
  }

  endFrame(): void {
    this.nextDrawStartsFrame = true
  }
}
