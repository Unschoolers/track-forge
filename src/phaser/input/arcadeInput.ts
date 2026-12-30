import type { ArcadeTool } from '@/application/appState'
import { courseSections } from '@/application/playground/sections'
import { editObject, objects } from '@/domain/editor/arcadeObjectives'
import type { EditorCommand, EditorState } from '@/domain/editor/editorState'
import type { Vector2 } from '@/domain/model'
import { coinRadius, targetRadius, MAX_COINS, type PlaygroundRules } from '@/domain/playground/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'

const TOUCH_RADIUS = 20
const DRAG_DISTANCE = 6

export interface ArcadeInput {
  selection: ArcadeTool
  geometry: () => TrackGeometry
  select: (selection: ArcadeTool) => void
  message: (message: string) => void
}

interface Context {
  readonly editor: () => EditorState
  readonly dispatch: (command: EditorCommand) => void
  readonly camera: { readonly zoom: number }
  readonly arcade?: () => ArcadeInput | undefined
}

function closest(rules: PlaygroundRules, position: Vector2, zoom: number) {
  let hit = -1
  let nearest = Infinity
  const radius = rules.kind === 'coin-rush' ? coinRadius : targetRadius
  objects(rules).forEach((point, index) => {
    const distance = Math.hypot(position.x - point.x, position.y - point.y)
    if (distance <= Math.max(radius(point), TOUCH_RADIUS / zoom) && distance < nearest) {
      nearest = distance
      hit = index
    }
  })
  return hit
}

export function beginArcadeGesture(context: Context, start: Vector2) {
  const input = context.arcade?.()
  const editor = context.editor()
  const rules = editor.objectives
  if (!input || !rules) return
  const zoom = context.camera.zoom
  const index = closest(rules, start, zoom)
  const original = objects(rules)[index]
  const moved = (point: Vector2) => Math.hypot(point.x - start.x, point.y - start.y) * zoom >= DRAG_DISTANCE
  function change(next: PlaygroundRules) {
    context.dispatch({ type: 'set-objectives', rules: next })
  }
  function move(point: Vector2) {
    if (original && moved(point) && rules) {
      change(editObject(rules, index, { x: original.x + point.x - start.x, y: original.y + point.y - start.y }))
    }
  }
  function finish(point: Vector2) {
    if (!input || !rules) return
    if (input.selection.mode === 'times') {
      if (!moved(point)) input.select({ mode: 'times', index: courseSections(editor, input.geometry()).at(point) })
      return
    }
    if (original) {
      move(point)
      input.select({ mode: 'objects', index })
    } else if (!moved(point)) {
      const updated = editObject(rules, -1, point)
      if (updated === rules) return input.message(`Limit reached · ${MAX_COINS} coins`)
      change(updated)
      input.select({ mode: 'objects', index: objects(updated).length - 1 })
    }
  }
  return { move, finish }
}
