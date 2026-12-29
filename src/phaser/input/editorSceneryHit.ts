import type { EditorSceneryChoice, EditorUiState } from '@/application/appState'
import type { SceneryVariant } from '@/domain/track/sceneryTransform'
import type { EditorState } from '@/domain/editor/editorState'
import type { Tree, Vector2 } from '@/domain/model'
import { TREE_SIZE, sceneryRotation, sceneryScale, scenerySquareContains } from '@/domain/track/sceneryTransform'
import { sceneryKindBelongsToEnvironment, type SceneryProp } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import type { TrackEnvironmentDefinition } from '@/presentation/environments/types'
import { getSceneryBitmap, raceTreeSpriteKind, sceneryPropSpriteKind, type ScenerySpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { canStandUpright, isUprightFrame, propOrientation, sceneryFacingRotation } from '@/presentation/environments/sceneryOrientation'

import { isOverheadCityProp } from '@/presentation/environments/sceneryView'

const SCENERY_TOUCH_MARGIN = 12
const RADIUS_PER_DIAMETER = 0.5
const SPRITE_CENTER = 0.5
const ALPHA_CHANNEL = 3
const PAINTED_ALPHA = 32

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
  readonly source: Tree | SceneryProp
  readonly distance: number
}

function paintedPixel(frame: ScenerySpriteKind, offset: Vector2, size: number, { rotation, mirrored }: { rotation: number; mirrored: boolean }): boolean {
  if (size <= 0) return false
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  const x = SPRITE_CENTER + (offset.x * cos + offset.y * sin) / size * (mirrored ? -1 : 1)
  const y = SPRITE_CENTER + (offset.y * cos - offset.x * sin) / size
  if (x < 0 || x >= 1 || y < 0 || y >= 1) return false
  const bitmap = getSceneryBitmap(frame, false)
  if (!bitmap) return false
  const pixel = bitmap.getContext('2d')?.getImageData(Math.floor(x * bitmap.width), Math.floor(y * bitmap.height), 1, 1)
  return (pixel?.data[ALPHA_CHANNEL] ?? 0) >= PAINTED_ALPHA
}

function propHitTransform(prop: SceneryProp) {
  if (isOverheadCityProp(prop.kind)) {
    return { scale: sceneryScale(prop), rotation: sceneryFacingRotation(prop.rotation ?? 0, prop.facing) }
  }
  const upright = canStandUpright(prop.kind) && isUprightFrame(prop.kind, sceneryPropSpriteKind(prop))
  return upright ? { scale: sceneryScale(prop) } : prop
}

function paintedSceneryHit(source: Tree | SceneryProp, world: Vector2, art: TrackEnvironmentDefinition['scenery']): boolean {
  const offset = { x: world.x - source.x, y: world.y - source.y }
  const scale = sceneryScale(source)
  if ('kind' in source) {
    const frame = sceneryPropSpriteKind(source)
    const radius = art[source.kind]?.radius ?? 0
    return paintedPixel(frame, offset, radius / RADIUS_PER_DIAMETER * scale, propOrientation(source, frame))
  }
  return paintedPixel(raceTreeSpriteKind(source), offset, TREE_SIZE * scale, { rotation: sceneryRotation(source), mirrored: false })
}

export function findSceneryHit(editor: EditorState, world: Vector2, zoom: number): SceneryHit | undefined {
  const candidates: SceneryHit[] = []
  let hasDirectedCandidate = false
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
    if (scenerySquareContains(radius, propHitTransform(source), world.x - source.x, world.y - source.y, margin)) {
      candidates.push({ type: 'prop', index, source, distance })
      hasDirectedCandidate ||= source.facing !== undefined
    }
  })
  // Trees are drawn after themed props, and later items win an exact tie.
  candidates.sort((a, b) => a.distance - b.distance || (a.type === b.type ? b.index - a.index : a.type === 'tree' ? -1 : 1))
  if (!hasDirectedCandidate || candidates.length < 2) return candidates[0]
  return candidates.find(({ source }) => paintedSceneryHit(source, world, art)) ?? candidates[0]
}
