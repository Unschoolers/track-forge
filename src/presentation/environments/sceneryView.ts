import { isDirectionalPropKind, SCENERY_FACINGS, type DirectionalPropKind } from '@/domain/track/sceneryTransform'
import type { SceneryProp, SceneryPropKind } from '@/domain/track/trackEnvironment'

const QUARTER = Math.PI / 2
const FULL = 2 * Math.PI
const SWITCH_MARGIN = Math.PI / 36

const QUARTER_TURN = 90
const THREE_QUARTER_TURN = 270

export function isMirroredAngle(angle: number): boolean {
  return angle >= QUARTER_TURN && angle < THREE_QUARTER_TURN
}

type OverheadBuildingKind = 'city-house' | 'city-building'
type OverheadCityKind = OverheadBuildingKind | 'city-bus-stop' | 'city-trash-bin'
export type ElevationPropKind = Exclude<DirectionalPropKind, OverheadCityKind>

export function isOverheadBuilding(kind: SceneryPropKind): kind is OverheadBuildingKind {
  return kind === 'city-house' || kind === 'city-building'
}

export function isOverheadCityProp(kind: SceneryPropKind): kind is OverheadCityKind {
  return isOverheadBuilding(kind) || kind === 'city-bus-stop' || kind === 'city-trash-bin'
}

export function usesDirectionalFrames(kind: SceneryPropKind): kind is ElevationPropKind {
  return isDirectionalPropKind(kind) && !isOverheadCityProp(kind)
}

export function hasDistinctSides(kind: SceneryPropKind): boolean {
  return kind === 'kids-blocks'
}

/** Positive screen rotation carries a south-facing prop west. Leave five
 * degrees either side of a diagonal so steering corrections don't flicker. */
function nearestTurn(rotation: number, previous: number | undefined): number {
  const angle = (rotation % FULL + FULL) % FULL
  if (previous !== undefined) {
    const delta = Math.abs(angle - previous * QUARTER)
    if (Math.min(delta, FULL - delta) < QUARTER / 2 + SWITCH_MARGIN) return previous
  }
  return Math.round(angle / QUARTER) % SCENERY_FACINGS.length
}

/** No track scan during camera motion. Share the same heading across the
 * whole scene and use the original collection between quarter turns. */
export class SceneryView {
  private source?: readonly SceneryProp[]
  private directional = false
  private turn: number | undefined
  private readonly projections: (readonly SceneryProp[])[] = []

  get hasDirections(): boolean { return this.directional }

  project(props: readonly SceneryProp[], rotation: number): readonly SceneryProp[] {
    if (props !== this.source) {
      this.source = props
      this.directional = props.some(prop => prop.facing !== undefined && usesDirectionalFrames(prop.kind))
      this.turn = undefined
      this.projections.length = 0
      this.projections.push(props)
    }
    if (!this.directional) return props
    const turn = nearestTurn(rotation, this.turn)
    this.turn = turn
    const cached = this.projections[turn]
    if (cached) return cached
    const projected = props.map(prop => turnedProp(prop, turn))
    this.projections[turn] = projected
    return projected
  }
}

function turnedProp(prop: SceneryProp, turn: number): SceneryProp {
  if (!prop.facing || !usesDirectionalFrames(prop.kind)) return prop
  const facing = SCENERY_FACINGS[(SCENERY_FACINGS.indexOf(prop.facing) + turn) % SCENERY_FACINGS.length]
  return facing ? { ...prop, facing } : prop
}
