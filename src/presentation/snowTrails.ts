import type { Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'

export type TrackVehicle = Pick<RaceVehicle, 'id' | 'x' | 'y' | 'angle' | 'speed' | 'slip' | 'braking' | 'grounded' | 'structureRunId' | 'finishedAt' | 'currentSurface'>
export interface SnowTrailSegment {
  readonly from: Vector2
  readonly to: Vector2
  readonly width: number
  readonly strength: number
}

const MIN_SPACING = 3
const MAX_LINK_DISTANCE = 80

/** Two rear tire contacts; the existing visual wheel positions use ±7
 * lateral and ±10 longitudinal world units. No simulation state is mutated. */
export function rearSnowWheels(vehicle: TrackVehicle): readonly Vector2[] {
  const c = Math.cos(vehicle.angle), s = Math.sin(vehicle.angle)
  return [-7, 7].map(side => ({ x: vehicle.x - 10 * c - side * s, y: vehicle.y - 10 * s + side * c }))
}

/** Keeps only the last contact of each wheel, not the complete trail history. */
export class SnowTrailSampler {
  private readonly previous = new Map<string, Vector2>()

  sample(vehicle: TrackVehicle, accepts: (point: Vector2, vehicle: TrackVehicle) => boolean, dt: number): readonly SnowTrailSegment[] {
    if (!vehicle.grounded || vehicle.structureRunId !== null || vehicle.finishedAt !== null || vehicle.speed < 15) {
      this.forget(vehicle.id)
      return []
    }
    const drift = Math.min(1, Math.abs(vehicle.slip) / 60)
    const width = 3.2 + drift * 1.8
    const strength = .24 + drift * .15 + (vehicle.braking ? .10 : 0)
    return rearSnowWheels(vehicle).flatMap((point, index) => {
      const key = vehicle.id + ':' + index
      const last = this.previous.get(key)
      if (!accepts(point, vehicle)) {
        this.previous.delete(key)
        return []
      }
      if (!last) { this.previous.set(key, point); return [] }
      const distance = Math.hypot(point.x - last.x, point.y - last.y)
      if (distance < MIN_SPACING) return []
      this.previous.set(key, point)
      // Never connect a recovery/teleport or a lost surface contact.
      if (distance > Math.min(MAX_LINK_DISTANCE, Math.max(24, vehicle.speed * dt + 20))) return []
      const middle = { x: (point.x + last.x) / 2, y: (point.y + last.y) / 2 }
      if (!accepts(last, vehicle) || !accepts(middle, vehicle)) return []
      return [{ from: last, to: point, width, strength }]
    })
  }

  forget(id: string): void {
    this.previous.delete(id + ':0')
    this.previous.delete(id + ':1')
  }

  clear(): void { this.previous.clear() }
}

export const SNOW_TRACK_CHUNK_SIZE = 256

/** Include the soft stroke footprint on both sides of a chunk boundary. */
export function snowTrailChunks(segment: SnowTrailSegment): readonly Vector2[] {
  const pad = segment.width / 2 + 2
  const size = SNOW_TRACK_CHUNK_SIZE
  const left = Math.floor((Math.min(segment.from.x, segment.to.x) - pad) / size)
  const right = Math.floor((Math.max(segment.from.x, segment.to.x) + pad) / size)
  const top = Math.floor((Math.min(segment.from.y, segment.to.y) - pad) / size)
  const bottom = Math.floor((Math.max(segment.from.y, segment.to.y) + pad) / size)
  const chunks: Vector2[] = []
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) chunks.push({ x, y })
  return chunks
}
