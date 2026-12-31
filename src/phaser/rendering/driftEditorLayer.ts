import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { driftLayout } from '@/application/editor/driftDraft'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { MIN_DRIFT_POINTS, road } from '@/domain/race/driftLayouts'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { driftMarkingBounds, DriftMarkings } from './driftMarkings'
import { pointHandles } from './editorRenderer'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const KEY = 'drift-editor-markings'
const GUIDE = { line: 0xffb24d, invalid: 0xff775b, stroke: 3 }

export function driftRoadGesture({ gestureStart, points }: AppSnapshot['editor']): boolean {
  return gestureStart !== null && gestureStart.points !== points
}

/** Keep the editor texture separate while a test drive sleeps the scene. */
export class DriftEditorLayer {
  private readonly markings: DriftMarkings
  private readonly handles: Phaser.GameObjects.Graphics
  private previous?: AppSnapshot
  private compiled?: { editor: AppSnapshot['editor']; path: RoadPath }
  private circuit?: { controls: AppSnapshot['editor']['points']; closed: AppSnapshot['editor']['points'] }
  private paintedPath?: RoadPath
  private zoom = 0

  constructor(scene: Phaser.Scene) {
    this.markings = new DriftMarkings(scene, KEY)
    this.handles = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.editorOverlay)
  }

  framingPoints(state: AppSnapshot) {
    const path = this.pathFor(state)
    const bounds = path && driftMarkingBounds(path.points)
    return bounds ? [{ x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.bottom }] : state.editor.points
  }

  geometryPoints({ points, routeKind }: AppSnapshot['editor']) {
    const first = points[0]
    if (routeKind !== 'circuit' || points.length <= MIN_DRIFT_POINTS || !first) return points
    if (this.circuit?.controls !== points) this.circuit = { controls: points, closed: [...points, first] }
    return this.circuit.closed
  }

  private sameHandles({ editor, editorUi, driftEditor }: AppSnapshot, zoom: number) {
    const previous = this.previous
    return previous?.editor.points === editor.points && previous.editor.routeKind === editor.routeKind &&
      driftRoadGesture(previous.editor) === driftRoadGesture(editor) && previous.driftEditor?.issue === driftEditor?.issue &&
      previous.editorUi.selectedPoint === editorUi.selectedPoint && this.zoom === zoom
  }

  render(state: AppSnapshot, view: GroundViewport): void {
    this.renderMarkings(state, view)
    if (this.sameHandles(state, view.zoom)) return
    const { editor, editorUi } = state
    const drawing = driftRoadGesture(editor)
    const issue = state.driftEditor?.issue
    this.zoom = view.zoom
    this.previous = state
    this.handles.clear()
    if (drawing || issue) this.drawSketch(editor, view.zoom, drawing)
    pointHandles(this.handles, editor, editorUi.selectedPoint ?? -1, 1 / view.zoom)
  }

  private pathFor(state: AppSnapshot): RoadPath | undefined {
    const { driftEditor, editor } = state
    if (!driftEditor || driftEditor.issue || driftRoadGesture(editor)) return undefined
    const compiled = this.compiled
    if (compiled?.editor.points === editor.points && compiled.editor.routeKind === editor.routeKind) return compiled.path
    const path = road(driftLayout(state, driftEditor))
    this.compiled = { editor, path }
    return path
  }

  private renderMarkings(state: AppSnapshot, view: GroundViewport): void {
    const path = this.pathFor(state)
    if (!path || !state.driftEditor) { this.markings.hide(); return }
    if (path !== this.paintedPath) {
      this.markings.setCourse(path, createDriftCourse(path, state.driftEditor.laps))
      this.paintedPath = path
    }
    this.markings.render(view)
  }

  private drawSketch(editor: AppSnapshot['editor'], zoom: number, drawing: boolean) {
    if (editor.points.length > 1) {
      this.handles.lineStyle(GUIDE.stroke / zoom, drawing ? GUIDE.line : GUIDE.invalid, 1)
      this.handles.beginPath()
      for (const [i, point] of editor.points.entries()) {
        if (i === 0) this.handles.moveTo(point.x, point.y)
        else this.handles.lineTo(point.x, point.y)
      }
      if (editor.routeKind === 'circuit' && !drawing) this.handles.closePath()
      this.handles.strokePath()
    }
  }

  invalidate(): void {
    this.markings.invalidate()
  }

  destroy() {
    this.markings.destroy()
    this.handles.destroy()
  }
}
