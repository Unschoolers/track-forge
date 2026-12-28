import {
  TEXTURE_BOUNDS_REJECTION,
  TEXTURE_CAPACITY_REJECTION,
  ZONE_BOUNDS_REJECTION,
  ZONE_CAPACITY_REJECTION,
  type EditorCommandRejection,
} from '@/domain/editor/editorConstraints'
import { TextureStroke } from '@/domain/editor/textureBrush'
import { ZoneStroke, type ZoneBrush } from '@/domain/editor/zoneBrush'
import type { TextureBrush, TexturePaint } from '@/domain/track/texturePaint'
import { supportsSceneryZones, type SceneryZones } from '@/domain/track/sceneryZones'
import type { Vector2 } from '@/domain/model'
import type { EditorRoadInput, PointerSample } from './editorRoadInput'

export interface TextureBrushCursor {
  readonly position: Vector2
  readonly brush: TextureBrush | ZoneBrush
}

export interface EditorTextureInputDependencies extends Pick<EditorRoadInput, 'dispatch' | 'editor' | 'tool'> {
  readonly textureBrush?: () => TextureBrush | undefined
  readonly zoneBrush?: () => ZoneBrush | undefined
  readonly onRejected?: (rejection: EditorCommandRejection) => void
}

type Stroke =
  | { readonly tool: 'texture'; readonly stroke: TextureStroke; readonly base: TexturePaint }
  | { readonly tool: 'zone'; readonly stroke: ZoneStroke; readonly base: SceneryZones }

const STROKE_REJECTIONS = {
  texture: { bounds: TEXTURE_BOUNDS_REJECTION, capacity: TEXTURE_CAPACITY_REJECTION },
  zone: { bounds: ZONE_BOUNDS_REJECTION, capacity: ZONE_CAPACITY_REJECTION },
}

export class EditorTextureInput {
  private draft: Stroke | undefined
  private pointer: PointerSample | undefined
  private capacityNotified = false

  constructor(
    private readonly dependencies: EditorTextureInputDependencies,
    private readonly worldPosition: (pointer: PointerSample) => Vector2,
  ) {}

  start(pointer: PointerSample): void {
    const brush = this.brush()
    if (!brush) return
    this.capacityNotified = false
    const editor = this.dependencies.editor()
    this.draft = 'kind' in brush
      ? { tool: 'zone', stroke: new ZoneStroke(brush, editor.sceneryZones), base: editor.sceneryZones }
      : { tool: 'texture', stroke: new TextureStroke(brush, editor.texturePaint), base: editor.texturePaint }
    this.move(pointer)
  }

  move(pointer: PointerSample): void {
    this.hover(pointer)
    const draft = this.activeDraft()
    if (!draft) return
    const rejection = draft.stroke.add(this.worldPosition(pointer))
    if (rejection) {
      if (draft.tool === 'zone' && rejection === 'capacity') {
        if (!this.capacityNotified) {
          this.capacityNotified = true
          this.dependencies.onRejected?.(STROKE_REJECTIONS.zone.capacity)
        }
        return
      }
      this.draft = undefined
      this.dependencies.onRejected?.(STROKE_REJECTIONS[draft.tool][rejection])
    }
  }

  finish(pointer: PointerSample): void {
    this.move(pointer)
    const draft = this.activeDraft()
    this.reset()
    if (draft?.tool === 'zone') {
      const zones = draft.stroke.preview()
      if (zones) this.dependencies.dispatch({ type: 'set-scenery-zones', zones })
    } else if (draft?.tool === 'texture') {
      const paint = draft.stroke.preview()
      if (paint) this.dependencies.dispatch({ type: 'set-texture-paint', paint })
    }
  }

  reset(): void {
    this.draft = undefined
    this.capacityNotified = false
    this.clearCursor()
  }

  preview(): TexturePaint | undefined {
    const draft = this.activeDraft()
    if (draft?.tool === 'texture') return draft.stroke.preview()
    return undefined
  }

  zonesPreview(): SceneryZones | undefined {
    const draft = this.activeDraft()
    if (draft?.tool === 'zone') return draft.stroke.preview()
    return undefined
  }

  cursor(): TextureBrushCursor | undefined {
    const brush = this.activeDraft()?.stroke.brush ?? this.brush()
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

  private activeDraft(): Stroke | undefined {
    const draft = this.draft
    if (!draft || draft.tool !== this.dependencies.tool() || !this.brush()) return undefined
    const editor = this.dependencies.editor()
    const base = draft.tool === 'zone' ? editor.sceneryZones : editor.texturePaint
    return draft.base === base ? draft : undefined
  }

  private brush(): TextureBrush | ZoneBrush | undefined {
    const { environmentId } = this.dependencies.editor()
    const tool = this.dependencies.tool()
    if (tool === 'zone' && supportsSceneryZones(environmentId)) return this.dependencies.zoneBrush?.()
    if (tool === 'texture' && environmentId === 'grass') return this.dependencies.textureBrush?.()
    return undefined
  }
}
