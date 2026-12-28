import { HOUSE_FACINGS } from '@/domain/track/sceneryTransform'
import type { SceneryProp } from '@/domain/track/trackEnvironment'

const QUARTER = Math.PI / 2
const FULL = 2 * Math.PI
const SWITCH_MARGIN = Math.PI / 36

/** Positive screen rotation carries a south-facing door west. Leave five
 * degrees either side of a diagonal so steering corrections don't flicker. */
function nearestTurn(rotation: number, previous: number | undefined): number {
  const angle = (rotation % FULL + FULL) % FULL
  if (previous !== undefined) {
    const delta = Math.abs(angle - previous * QUARTER)
    if (Math.min(delta, FULL - delta) < QUARTER / 2 + SWITCH_MARGIN) return previous
  }
  return Math.round(angle / QUARTER) % HOUSE_FACINGS.length
}

/** No track scan during camera motion. Share the same heading across the
 * whole street and use the original collection between quarter turns. */
export class HouseView {
  private source?: readonly SceneryProp[]
  private directional = false
  private turn: number | undefined
  private projected: readonly SceneryProp[] = []

  get hasDirections(): boolean { return this.directional }

  project(props: readonly SceneryProp[], rotation: number): readonly SceneryProp[] {
    if (props !== this.source) {
      this.source = props
      this.directional = props.some(prop => prop.facing !== undefined)
      this.turn = undefined
      this.projected = props
    }
    if (!this.directional) return props
    const turn = nearestTurn(rotation, this.turn)
    if (turn !== this.turn) {
      this.turn = turn
      this.projected = turn === 0 ? props : props.map(prop => turnedHouse(prop, turn))
    }
    return this.projected
  }
}

function turnedHouse(prop: SceneryProp, turn: number): SceneryProp {
  if (!prop.facing) return prop
  const facing = HOUSE_FACINGS[(HOUSE_FACINGS.indexOf(prop.facing) + turn) % HOUSE_FACINGS.length]
  return facing ? { ...prop, facing } : prop
}
