import type { EditorCommand, EditorState } from '@/domain/editor/editorState'
import { applyEditorCommand, patchEditorState } from '@/domain/editor/editorState'
import { strokeControls } from '@/domain/editor/driftDrawing'
import { LOT, street } from '@/domain/race/driftLayouts'
import type { TrackPoint, Vector2 } from '@/domain/model'

const ROAD_COMMAND_TYPES = [
  'begin-gesture', 'add-point', 'move-point', 'erase-point', 'insert-point', 'clear', 'finalize-draw',
  'normalize-loop', 'end-gesture', 'cancel-gesture', 'undo', 'redo',
] as const satisfies readonly EditorCommand['type'][]
type RoadCommand = Extract<EditorCommand, { type: (typeof ROAD_COMMAND_TYPES)[number] }>

export function editDriftRoad(
  editor: EditorState,
  command: EditorCommand | { readonly type: 'reverse-drift' },
): EditorState {
  if (command.type === 'reverse-drift') return reverseRoad(editor)
  if (!isRoadCommand(command)) return editor
  if (command.type === 'normalize-loop') return editor
  if (command.type === 'finalize-draw') return finalizeRoadStroke(editor, command)
  if (command.type === 'clear') return editor.points.length ? patchEditorState(editor, { points: [] }) : editor

  const safeCommand = clampCommand(command)
  if (!safeCommand) return editor
  return applyEditorCommand(editor, safeCommand).state
}

function isRoadCommand(command: EditorCommand): command is RoadCommand {
  return ROAD_COMMAND_TYPES.some(type => type === command.type)
}

function clampCommand(command: RoadCommand): RoadCommand | undefined {
  switch (command.type) {
    case 'add-point': {
      const point = roadPoint(command.point)
      return point ? { ...command, point } : undefined
    }
    case 'move-point': {
      const point = safePosition(command.point)
      return point ? { ...command, point } : undefined
    }
    case 'insert-point': {
      const point = roadPoint(command.point)
      return point ? { ...command, point } : undefined
    }
    default:
      return command
  }
}

function safePosition(point: Vector2): Vector2 | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined
  return { x: clampCoordinate(point.x, LOT.width), y: clampCoordinate(point.y, LOT.height) }
}

function roadPoint(point: Vector2): TrackPoint | undefined {
  const position = safePosition(point)
  return position ? street([position])[0] : undefined
}

function clampCoordinate(value: number, size: number): number {
  return Math.max(LOT.margin, Math.min(size - LOT.margin, value))
}

function finalizeRoadStroke(
  editor: EditorState,
  command: Extract<EditorCommand, { type: 'finalize-draw' }>,
): EditorState {
  const startIndex = command.startIndex
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex > editor.points.length ||
      !Number.isFinite(command.zoom) || command.zoom <= 0) return editor

  const prefix = editor.points.slice(0, startIndex)
  const samples = safePositions(editor.points.slice(startIndex))
  if (!samples?.length) return cancelStroke(editor)
  const additions = strokeControls({ routeKind: editor.routeKind, points: prefix }, samples, command.zoom)
  if (!additions.length) return cancelStroke(editor)
  const points = [...prefix, ...additions]
  return patchEditorState(editor, { points })
}

function cancelStroke(editor: EditorState): EditorState {
  return applyEditorCommand(editor, { type: 'cancel-gesture' }).state
}

function safePositions(points: readonly Vector2[]): readonly Vector2[] | undefined {
  const positions: Vector2[] = []
  for (const point of points) {
    const position = safePosition(point)
    if (!position) return undefined
    positions.push(position)
  }
  return positions
}

function reverseRoad(editor: EditorState): EditorState {
  if (editor.routeKind === 'circuit') {
    const [start, ...route] = editor.points
    return start && route.length > 1
      ? patchEditorState(editor, { points: [start, ...route.reverse()] })
      : editor
  }
  return editor.points.length > 1
    ? patchEditorState(editor, { points: [...editor.points].reverse() })
    : editor
}
