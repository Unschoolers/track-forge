import { ROAD_GEOMETRY } from '@/domain/config'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { Vector2 } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { distanceFromJumpLip, jumpLipCoordinates, type JumpLip } from '@/domain/track/roadSurface'

interface JumpTakeoff {
  readonly height: number
  readonly grade: number
  readonly longitudinalSpeed: number
}

function sampleJumpTakeoff(path: RoadPath, lip: JumpLip, crossing: Vector2, longitudinalSpeed: number): JumpTakeoff {
  const height = path.roadSurface.atSegmentEnd(lip.beforeIndex, crossing, lip.direction).height
  if (lip.crestHeight !== undefined) return { height, grade: lip.grade, longitudinalSpeed }
  const previous = {
    x: crossing.x - lip.tangent.x * lip.segmentLength,
    y: crossing.y - lip.tangent.y * lip.segmentLength,
  }
  const previousHeight = path.terrainSurface.heightAt(previous) + path.roadSurface.at(lip.beforeIndex).structureHeight
  return { height, grade: Math.atan2(height - previousHeight, lip.segmentLength), longitudinalSpeed }
}

/** Only an actual forward sweep across the supported ramp's finite lip launches a car. */
export function findJumpTakeoff(
  path: RoadPath,
  previous: Pick<RaceVehicle, 'x' | 'y' | 'grounded' | 'pathIndex'>,
  moved: Pick<RaceVehicle, 'x' | 'y' | 'vx' | 'vy'>,
  previousRunId: string | null,
): JumpTakeoff | undefined {
  if (!previous.grounded || !previousRunId?.startsWith('jump:')) return undefined
  const lip = path.roadSurface.jumpLips.find(candidate => candidate.runId === previousRunId)
  if (!lip || lip.grade <= 0 || !path.points[previous.pathIndex]) return undefined
  if (distanceFromJumpLip(path, previous.pathIndex, lip) > ROAD_GEOMETRY.onRoadRadius + lip.segmentLength) return undefined
  const before = jumpLipCoordinates(lip, previous)
  const after = jumpLipCoordinates(lip, moved)
  const longitudinalSpeed = moved.vx * lip.tangent.x + moved.vy * lip.tangent.y
  if (before.along >= 0 || after.along < 0 || longitudinalSpeed <= 0) return undefined
  const fraction = -before.along / (after.along - before.along)
  const lateral = before.lateral + (after.lateral - before.lateral) * fraction
  if (Math.abs(lateral) > ROAD_GEOMETRY.onRoadRadius) return undefined
  const crossing = {
    x: previous.x + (moved.x - previous.x) * fraction,
    y: previous.y + (moved.y - previous.y) * fraction,
  }
  return sampleJumpTakeoff(path, lip, crossing, longitudinalSpeed)
}
