import type { EditorSceneryChoice, EditorUiState } from '@/application/appState'
import type { SceneryVariant } from '@/domain/track/sceneryTransform'
import type { EditorState } from '@/domain/editor/editorState'
import type { Vector2 } from '@/domain/model'
import { TREE_SIZE, sceneryScale, scenerySquareContains } from '@/domain/track/sceneryTransform'
import { sceneryKindBelongsToEnvironment } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { canStandUpright, isUprightFrame } from '@/presentation/environments/sceneryOrientation'

const SCENERY_TOUCH_MARGIN = 12
const RADIUS_PER_DIAMETER = 0.5

export interface SceneryGesture {
  readonly type: 'tree' | 'prop' | 'empty'
  readonly index: number
  readonly source: Vector2 | undefined
  readonly environmentId: EditorState['environmentId']
  readonly choice: EditorSceneryChoice
  readonly variant: SceneryVariant | undefined
  readonly copy: EditorUiState['sceneryCopy']
  readonly start: Vector2
  readonly offset: Vector2
  position: Vector2
  dragging: boolean
}

interface SceneryHit {
  readonly type: 'tree' | 'prop'
  readonly index: number
  readonly source: Vector2
  readonly distance: number
}

export function findSceneryHit(editor: EditorState, world: Vector2, zoom: number): SceneryHit | undefined {
  const candidates: SceneryHit[] = []
  const margin = SCENERY_TOUCH_MARGIN / zoom
  const art = getTrackEnvironment(editor.environmentId).scenery
  editor.trees.forEach((source, index) => {
    const distance = Math.hypot(world.x - source.x, world.y - source.y)
    if (scenerySquareContains(TREE_SIZE * RADIUS_PER_DIAMETER, source, world.x - source.x, world.y - source.y, margin)) candidates.push({ type: 'tree', index, source, distance })
  })
  editor.scenery.forEach((source, index) => {
    if (!sceneryKindBelongsToEnvironment(source.kind, editor.environmentId)) return
    const radius = art[source.kind]?.radius ?? 0
    const distance = Math.hypot(world.x - source.x, world.y - source.y)
    const upright = canStandUpright(source.kind) && isUprightFrame(source.kind, sceneryPropSpriteKind(source))
    const transform = upright ? { scale: sceneryScale(source) } : source
    if (scenerySquareContains(radius, transform, world.x - source.x, world.y - source.y, margin)) candidates.push({ type: 'prop', index, source, distance })
  })
  // Trees are drawn after themed props, and later items win an exact tie.
  candidates.sort((a, b) => a.distance - b.distance || (a.type === b.type ? b.index - a.index : a.type === 'tree' ? -1 : 1))
  return candidates[0]
}
