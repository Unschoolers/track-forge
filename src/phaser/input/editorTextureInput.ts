import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import {
  TEXTURE_BOUNDS_REJECTION,
  TEXTURE_CAPACITY_REJECTION,
  ZONE_BOUNDS_REJECTION,
  ZONE_CAPACITY_REJECTION,
  type EditorCommandRejection,
} from '@/domain/editor/editorConstraints'
import { TextureStroke } from '@/domain/editor/textureBrush'
import { ZoneStroke, type ZoneBrush } from '@/domain/editor/zoneBrush'
import { textureMaterialsForEnvironment, type TextureBrush, type TexturePaint } from '@/domain/track/texturePaint'
import { ZONE_CELL_SIZE, supportsSceneryZones, zoneCellKey, type SceneryZones } from '@/domain/track/sceneryZones'
import { zoneCellIndex, type ZoneCellWindow } from '@/domain/track/zoneCellIndex'
import type { Vector2 } from '@/domain/model'
import type { EditorRoadInput, PointerSample } from './editorRoadInput'

export interface TextureBrushCursor {
  readonly position: Vector2
  readonly brush: TextureBrush | ZoneBrush
  readonly rejected?: boolean
  readonly selecting?: boolean
}

export interface EditorTextureInputDependencies extends Pick<EditorRoadInput, 'dispatch' | 'editor' | 'tool'> {
  readonly textureBrush?: () => TextureBrush | undefined
  readonly zoneBrush?: () => ZoneBrush | undefined
  readonly zoneEditMode?: () => boolean
  readonly onZoneSelected?: (target: Vector2 | null) => void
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
  private selectionStart: PointerSample | undefined
  private rejected = false
  private capacityNotified = false

  constructor(
    private readonly dependencies: EditorTextureInputDependencies,
    private readonly worldPosition: (pointer: PointerSample) => Vector2,
  ) {}

  start(pointer: PointerSample): void {
    const brush = this.brush()
    if (!brush) return
    this.rejected = false
    this.capacityNotified = false
    if ('kind' in brush && this.dependencies.zoneEditMode?.()) {
      this.selectionStart = pointer
      this.hover(pointer)
      return
    }
    const editor = this.dependencies.editor()
    this.draft = 'kind' in brush
      ? { tool: 'zone', stroke: new ZoneStroke(brush, activeSceneryZones(editor)), base: activeSceneryZones(editor) }
      : { tool: 'texture', stroke: new TextureStroke(brush, activeTexturePaint(editor)), base: activeTexturePaint(editor) }
    this.move(pointer)
  }

  move(pointer: PointerSample): void {
    this.hover(pointer)
    const draft = this.activeDraft()
    if (!draft) return
    const rejection = draft.stroke.add(this.worldPosition(pointer))
    if (rejection) {
      if (draft.tool === 'zone' && rejection === 'capacity') {
        this.rejected = true
        if (!this.capacityNotified) {
          this.capacityNotified = true
          this.dependencies.onRejected?.(STROKE_REJECTIONS.zone.capacity)
        }
        return
      }
      this.draft = undefined
      this.rejected = true
      this.dependencies.onRejected?.(STROKE_REJECTIONS[draft.tool][rejection])
    }
  }

  finish(pointer: PointerSample): void {
    if (this.selectionStart) {
      this.finishSelection(pointer)
      this.reset()
      return
    }
    this.move(pointer)
    const draft = this.activeDraft()
    this.reset()
    if (draft?.tool === 'zone') {
      const zones = draft.stroke.materialize()
      if (zones) this.dependencies.dispatch({ type: 'set-scenery-zones', zones })
    } else if (draft?.tool === 'texture') {
      const paint = draft.stroke.preview()
      if (paint) this.dependencies.dispatch({ type: 'set-texture-paint', paint })
    }
  }

  private finishSelection(pointer: PointerSample): void {
    const start = this.selectionStart
    const tapTolerance = 8
    if (!start || Math.hypot(pointer.x - start.x, pointer.y - start.y) > tapTolerance) return
    const position = this.worldPosition(pointer)
    const target = { x: Math.floor(position.x / ZONE_CELL_SIZE), y: Math.floor(position.y / ZONE_CELL_SIZE) }
    const zones = activeSceneryZones(this.dependencies.editor())
    this.dependencies.onZoneSelected?.(zoneCellIndex(zones).cellAt(zoneCellKey(target.x, target.y)) ? target : null)
  }

  reset(): void {
    this.selectionStart = undefined
    this.rejected = false
    this.capacityNotified = false
    this.draft = undefined
    this.clearCursor()
  }

  preview(): TexturePaint | undefined {
    const draft = this.activeDraft()
    if (draft?.tool === 'texture') return draft.stroke.preview()
    return undefined
  }

  zonesPreview(): ZoneCellWindow | undefined {
    const draft = this.activeDraft()
    if (draft?.tool === 'zone') return draft.stroke.preview()
    return undefined
  }

  cursor(): TextureBrushCursor | undefined {
    const brush = this.activeDraft()?.stroke.brush ?? this.brush()
    if (!brush || !this.pointer) return undefined
    return {
      brush, position: this.worldPosition(this.pointer),
      ...(this.rejected ? { rejected: true } : {}),
      ...('kind' in brush && this.dependencies.zoneEditMode?.() ? { selecting: true } : {}),
    }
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
    const base = draft.tool === 'zone' ? activeSceneryZones(editor) : activeTexturePaint(editor)
    return draft.base === base ? draft : undefined
  }

  private brush(): TextureBrush | ZoneBrush | undefined {
    const { environmentId } = this.dependencies.editor()
    const tool = this.dependencies.tool()
    if (tool === 'zone' && supportsSceneryZones(environmentId)) return this.dependencies.zoneBrush?.()
    if (tool === 'texture' && textureMaterialsForEnvironment(environmentId).length > 0) return this.dependencies.textureBrush?.()
    return undefined
  }
}
