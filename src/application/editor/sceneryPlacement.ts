import { naturalSceneryTransform } from '@/application/editor/naturalSceneryTransform'
import type { EditorCommand } from '@/domain/editor/editorState'
import type { Tree, Vector2 } from '@/domain/model'
import type { SceneryVariant } from '@/domain/track/sceneryTransform'
import type { SceneryProp, SceneryPropKind } from '@/domain/track/trackEnvironment'

type SceneryPlacement = Extract<EditorCommand, { type: 'add-tree' | 'add-scenery-prop' }>

export function sceneryPlacement(
  kind: 'tree' | SceneryPropKind,
  position: Vector2,
  variant: SceneryVariant | undefined,
): SceneryPlacement {
  const transform = variant === undefined ? naturalSceneryTransform(kind, position) : { variant }
  const placement = { ...position, ...transform }
  return kind === 'tree' ? { type: 'add-tree', tree: placement } : { type: 'add-scenery-prop', prop: { kind, ...placement } }
}

export function copySceneryPlacement(copy: Tree | SceneryProp, { x, y }: Vector2): SceneryPlacement {
  return 'kind' in copy
    ? { type: 'add-scenery-prop', prop: { ...copy, x, y } }
    : { type: 'add-tree', tree: { ...copy, x, y } }
}
