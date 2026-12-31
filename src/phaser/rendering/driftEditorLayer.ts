import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { driftLayout } from '@/application/editor/driftDraft'
import { MAX_ROAD_CONTROL_LENGTH } from '@/domain/track/roadLength'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { HALF, LOT, road } from '@/domain/race/driftLayouts'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { lot } from '@/presentation/driftLot'
import { createDriftParking } from './driftGround'
import { pointHandles } from './editorRenderer'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const KEY = 'drift-editor-markings'
const GUIDE = { border: 0xffcc7d, line: 0xffb24d, invalid: 0xff775b, stroke: 3, outer: 0x09121a, shade: 0.66, opacity: 0.85 }
export const LOT_CORNERS = [
  { x: LOT.margin, y: LOT.margin },
  { x: LOT.width - LOT.margin, y: LOT.height - LOT.margin },
]

/** Keep the editor texture separate while a test drive sleeps the scene. */
export class DriftEditorLayer {
  private readonly parking: ReturnType<typeof createDriftParking>
  private readonly texture: Phaser.Textures.CanvasTexture
  private readonly image: Phaser.GameObjects.Image
  private readonly handles: Phaser.GameObjects.Graphics
  private previous?: AppSnapshot
  private paintedPoints?: AppSnapshot['editor']['points']
  private zoom = 0

  constructor(private readonly scene: Phaser.Scene) {
    this.parking = createDriftParking(scene)
    const texture = scene.textures.createCanvas(KEY, LOT.width, LOT.height)
    if (!texture) throw new Error('Unable to draw Drift course')
    this.texture = texture
    this.image = scene.add.image(0, 0, KEY).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.road)
    this.handles = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.editorOverlay)
    const frame = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.terrain)
    const extent = MAX_ROAD_CONTROL_LENGTH
    frame.fillStyle(GUIDE.outer, GUIDE.shade)
    frame.fillRect(-extent, -extent, extent + extent, extent)
    frame.fillRect(-extent, LOT.height, extent + extent, extent)
    frame.fillRect(-extent, 0, extent, LOT.height)
    frame.fillRect(LOT.width, 0, extent, LOT.height)
    frame.lineStyle(GUIDE.stroke, GUIDE.border, GUIDE.opacity)
    frame.strokeRect(0, 0, LOT.width, LOT.height)
  }

  render(state: AppSnapshot, view: GroundViewport): void {
    const draft = state.driftEditor
    if (!draft) return
    this.parking.render(view)
    const { editor, editorUi } = state
    const previous = this.previous
    const changed = this.courseChanged(state)
    if (!changed && previous?.editorUi.selectedPoint === editorUi.selectedPoint && this.zoom === view.zoom) return
    this.zoom = view.zoom
    this.previous = state
    const sketch = !!editor.gestureStart || !!draft.issue
    if (changed) this.drawCourse(state, sketch)
    this.handles.clear()
    if (sketch) this.drawSketch(editor, view.zoom)
    pointHandles(this.handles, editor, editorUi.selectedPoint ?? -1, 1 / view.zoom)
  }

  private drawSketch(editor: AppSnapshot['editor'], zoom: number) {
    if (editor.points.length > 1) {
      this.handles.lineStyle(GUIDE.stroke / zoom, editor.gestureStart ? GUIDE.line : GUIDE.invalid, 1)
      this.handles.beginPath()
      for (const [i, point] of editor.points.entries()) {
        if (i === 0) this.handles.moveTo(point.x, point.y)
        else this.handles.lineTo(point.x, point.y)
      }
      if (editor.routeKind === 'circuit' && !editor.gestureStart) this.handles.closePath()
      this.handles.strokePath()
    }
  }

  private courseChanged({ editor }: AppSnapshot) {
    const before = this.previous?.editor
    return before?.points !== editor.points || !!before.gestureStart !== !!editor.gestureStart
  }

  private drawCourse(state: AppSnapshot, sketch: boolean) {
    const draft = state.driftEditor
    this.image.setVisible(!sketch)
    if (!draft || sketch || state.editor.points === this.paintedPoints) return
    this.paintedPoints = state.editor.points
    const path = road(driftLayout(state, draft))
    const ctx = this.texture.getContext()
    ctx.clearRect(0, 0, LOT.width, LOT.height)
    lot(path, createDriftCourse(path, draft.laps))(ctx, { x: LOT.width * HALF, y: LOT.height * HALF }, LOT.width * HALF)
    this.texture.refresh()
  }

  destroy() {
    this.parking.destroy()
    this.image.destroy()
    this.scene.textures.remove(KEY)
  }
}
