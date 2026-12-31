import type { GhostAppearance } from '@/domain/race/ghostAppearance'
import type { GhostRaceConditions } from '@/domain/race/ghostRaceConditions'
import type { PaintChoice } from '@/domain/progression/carPaint'
import type { PaintColor } from '@/domain/progression/carPaint'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { PlayerTuning } from '@/domain/race/playerTuning'
import { normalizeRouteKind, type CarId, type Track } from '@/domain/model'
import type { PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import type { RaceVehicle } from '@/domain/race/raceState'

export interface GhostSetup {
  readonly appearance?: GhostAppearance
  readonly conditions?: GhostRaceConditions
  readonly car: CarId
  readonly laps: number
  /** Metadata only; never part of the ghost identity. */
  readonly playerTuning?: PlayerTuning
}
export type GhostAvailability =
  | { readonly kind: 'exact'; readonly time: number }
  | { readonly kind: 'different-setup'; readonly setup: GhostSetup }
  | { readonly kind: 'none' }

export interface GhostFrame {
  readonly t: number
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly z: number
  readonly structureRunId: string | null
  /** This pose starts after a recovery; never interpolate into it. */
  readonly cut?: boolean
}
export interface GhostRun {
  readonly appearance?: GhostAppearance
  readonly conditions?: GhostRaceConditions
  readonly playerTuning?: PlayerTuning
  readonly car: CarId
  readonly time: number
  readonly frames: readonly GhostFrame[]
  readonly splits?: readonly number[]
}
export interface GhostPose extends GhostFrame {
  readonly appearance?: GhostAppearance
  readonly car: CarId
  /** Present only for nearby human players, never saved replay ghosts. */
  readonly identity?: PlayerIdentity
  /** Nearby lineup cosmetic, not a recorded replay or physics property. */
  readonly paint?: PaintChoice
  readonly skin?: VehicleSkinId
  readonly neonColor?: PaintColor
}
export interface GhostStore {
  availableSetups?(track: Track): readonly GhostSetup[]
  availability?(track: Track, setup: GhostSetup): GhostAvailability
  load(track: Track, setup: GhostSetup): GhostRun | null
  record(track: Track, setup: GhostSetup, time: number, frames: readonly GhostFrame[], splits?: readonly number[]): boolean
}

export const MAX_GHOST_FRAMES = 3000 // Long runs compact older samples.

export function ghostTrackPrefix(track: Track): string {
  return normalizeRouteKind(track.routeKind) === 'point-to-point' ? `point-to-point|${track.id}` : track.id
}

/** Read from the right because a legacy track ID can itself contain separators. */
export function ghostTrackPrefixFromKey(key: string): string {
  const suffixFields = 5 // revision, start ratio, direction, car and laps
  return key.split('|').slice(0, -suffixFields).join('|')
}

/** Track edits and a changed race setup must never reuse a stale ghost. */
export function ghostRaceKey(track: Track, setup: GhostSetup): string {
  const open = normalizeRouteKind(track.routeKind) === 'point-to-point'
  return [
    ghostTrackPrefix(track), track.raceRevision ?? track.updatedAt, open ? 0 : track.start?.ratio ?? 0,
    !open && track.start?.reversed ? 'reverse' : 'forward',
    setup.car, setup.laps,
  ].join('|')
}

export function captureGhost(vehicle: RaceVehicle, t: number): GhostFrame {
  return {
    t, x: vehicle.x, y: vehicle.y, angle: vehicle.angle,
    z: vehicle.z, structureRunId: vehicle.structureRunId,
  }
}

// A session may alternate fixed-step and display clocks. Verify both bounds
// on every hit so scrubbing, restarts and replacing the run need no reset.
function ghostFrameIndex(frames: readonly GhostFrame[], time: number, hint?: number): number {
  if (hint !== undefined) {
    const upper = frames[hint]
    if (upper && upper.t >= time && (frames[hint - 1]?.t ?? Infinity) < time) return hint
    if (upper && upper.t < time && (frames[hint + 1]?.t ?? -Infinity) >= time) return hint + 1
  }
  let low = 0
  let high = frames.length - 1
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if ((frames[mid]?.t ?? Infinity) < time) low = mid + 1
    else high = mid
  }
  return low
}

export function ghostPoseAt(run: GhostRun, time: number, cursor?: { index: number }): GhostPose | null {
  const frames = run.frames
  if (!frames.length || !Number.isFinite(time) || time < 0 || time > run.time) return null
  const first = frames[0]
  if (!first) return null
  const appearance = run.appearance ? { appearance: run.appearance } : {}
  if (time <= first.t) return { ...first, car: run.car, ...appearance }
  const low = ghostFrameIndex(frames, time, cursor?.index)
  if (cursor) cursor.index = low
  const next = frames[low]
  const previous = frames[Math.max(0, low - 1)]
  if (!next || !previous) return { ...first, car: run.car, ...appearance }
  if (next.cut && time < next.t) return { ...previous, t: time, car: run.car, ...appearance }
  const fraction = Math.max(0, Math.min(1,
    (time - previous.t) / Math.max(0.000001, next.t - previous.t)))
  const lerp = (a: number, b: number): number => a + (b - a) * fraction
  const turn = Math.atan2(Math.sin(next.angle - previous.angle), Math.cos(next.angle - previous.angle))
  return {
    car: run.car,
    ...appearance,
    t: time,
    x: lerp(previous.x, next.x),
    y: lerp(previous.y, next.y),
    z: lerp(previous.z, next.z),
    angle: previous.angle + turn * fraction,
    structureRunId: fraction < 0.5 ? previous.structureRunId : next.structureRunId,
  }
}
