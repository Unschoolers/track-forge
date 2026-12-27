import type { EditorCommand, EditorState } from '@/domain/editor/editorState'
import type { EditorSurface, EditorTool } from '@/domain/editor/editorGeometry'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { EditorCamera } from '@/phaser/camera/editorCamera'

export interface PointerSample {
  readonly id: number
  readonly x: number
  readonly y: number
}

export interface EditorRoadInput {
  readonly camera: EditorCamera
  readonly tool: () => EditorTool
  readonly surface: () => EditorSurface
  readonly editor: () => EditorState
  readonly path?: () => RoadPath
  readonly dispatch: (command: EditorCommand) => void
}
