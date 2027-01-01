import type { AppSnapshot } from '@/application/appState'
import { driftLayout } from '@/application/editor/driftDraft'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { road } from '@/domain/race/driftLayouts'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { driftMarkingBounds, type DriftMarkings } from './driftMarkings'

type CourseMarkings = Pick<DriftMarkings, 'setCourse' | 'hide' | 'render' | 'invalidate' | 'destroy'>

export function driftRoadGesture({ gestureStart, points }: AppSnapshot['editor']): boolean {
  return gestureStart !== null && gestureStart.points !== points
}

export function showDriftCones({ driftEditor, editor }: AppSnapshot): boolean {
  return Boolean(driftEditor && !driftEditor.issue && !driftRoadGesture(editor))
}

/** Keep the editor texture separate while a test drive sleeps the scene. */
export class DriftEditorLayer {
  private compiled?: { editor: AppSnapshot['editor']; path: RoadPath }
  private paintedPath?: RoadPath

  constructor(private readonly markings: CourseMarkings) {}

  framingPoints(state: AppSnapshot) {
    const path = this.pathFor(state)
    const bounds = path && driftMarkingBounds(path.points)
    return bounds ? [{ x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.bottom }] : state.editor.points
  }

  private pathFor(state: AppSnapshot): RoadPath | undefined {
    const { driftEditor, editor } = state
    if (!driftEditor || !showDriftCones(state)) return undefined
    const compiled = this.compiled
    if (compiled?.editor.points === editor.points && compiled.editor.routeKind === editor.routeKind && compiled.editor.drift?.laps === editor.drift?.laps) return compiled.path
    const path = road(driftLayout(state, driftEditor))
    this.compiled = { editor, path }
    return path
  }

  render(state: AppSnapshot, view: GroundViewport): void {
    const path = this.pathFor(state)
    if (!path || !state.driftEditor) { this.markings.hide(); return }
    if (path !== this.paintedPath) {
      this.markings.setCourse(path, createDriftCourse(path, state.driftEditor.laps))
      this.paintedPath = path
    }
    this.markings.render(view)
  }

  invalidate(): void {
    this.markings.invalidate()
  }

  destroy() {
    this.markings.destroy()
  }
}
