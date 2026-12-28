import {
  TEXTURE_BOUNDS_REJECTION,
  TEXTURE_CAPACITY_REJECTION,
  type EditorCommandRejection,
} from '@/domain/editor/editorConstraints'
import { TextureStroke } from '@/domain/editor/textureBrush'
import type { TextureBrush, TexturePaint } from '@/domain/track/texturePaint'
import type { Vector2 } from '@/domain/model'
import type { EditorRoadInput, PointerSample } from './editorRoadInput'

export interface TextureBrushCursor {
  readonly position: Vector2
  readonly brush: TextureBrush
}

export interface EditorTextureInputDependencies extends Pick<EditorRoadInput, 'dispatch' | 'editor' | 'tool'> {
  readonly textureBrush?: () => TextureBrush | undefined
  readonly onRejected?: (rejection: EditorCommandRejection) => void
}

export class EditorTextureInput {
  private stroke: TextureStroke | undefined
  private base: TexturePaint | undefined
  private pointer: PointerSample | undefined

  constructor(
    private readonly dependencies: EditorTextureInputDependencies,
    private readonly worldPosition: (pointer: PointerSample) => Vector2,
  ) {}

  start(pointer: PointerSample): void {
    const brush = this.brush()
    if (!brush) return
    this.base = this.dependencies.editor().texturePaint
    this.stroke = new TextureStroke(brush, this.base ?? [])
    this.move(pointer)
  }

  move(pointer: PointerSample): void {
    this.hover(pointer)
    const rejection = this.stroke?.add(this.worldPosition(pointer))
    if (rejection) {
      this.stroke = undefined
      this.dependencies.onRejected?.(rejection === 'capacity' ? TEXTURE_CAPACITY_REJECTION : TEXTURE_BOUNDS_REJECTION)
    }
  }

  finish(pointer: PointerSample): void {
    const active = this.brush() && this.base === this.dependencies.editor().texturePaint
    if (active) this.move(pointer)
    const paint = active ? this.preview() : undefined
    this.reset()
    if (paint) this.dependencies.dispatch({ type: 'set-texture-paint', paint })
  }

  reset(): void {
    this.stroke = undefined
    this.base = undefined
    this.clearCursor()
  }

  preview(): TexturePaint | undefined {
    return this.stroke?.preview()
  }

  cursor(): TextureBrushCursor | undefined {
    const brush = this.stroke?.brush ?? this.brush()
    return brush && this.pointer ? { brush, position: this.worldPosition(this.pointer) } : undefined
  }

  hover(pointer: PointerSample): boolean {
    if (!this.brush()) return this.clearCursor()
    this.pointer = pointer
    return true
  }

  clearCursor(): boolean {
    if (!this.pointer) return false
    this.pointer = undefined
    return true
  }

  private brush(): TextureBrush | undefined {
    if (this.dependencies.tool() !== 'texture' || this.dependencies.editor().environmentId !== 'grass') return undefined
    return this.dependencies.textureBrush?.()
  }
}
