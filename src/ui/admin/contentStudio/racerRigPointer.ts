import { width, height } from '@/presentation/racerMotion/mesh'
import { rigLandmarks, type RigLandmark, type RigProfile } from '@/presentation/racerMotion/rigEditing'
import { panRigView, unprojectRigPoint, type RigView, type RigPoint } from './racerRigViewport'

type Drag =
  | { readonly pointer: number; readonly mode: 'joint'; readonly id: RigLandmark; readonly dx: number; readonly dy: number }
  | { readonly pointer: number; readonly mode: 'pan'; readonly point: RigPoint; readonly view: RigView }

interface PointerOptions {
  readonly overlay: HTMLElement
  readonly state: () => { profile: RigProfile | undefined; selected: RigLandmark; view: RigView; panning: boolean }
  readonly onJoint: (id: RigLandmark) => void
  readonly onMove: (id: RigLandmark, x: number, y: number) => void
  readonly setView: (view: RigView) => void
}

export function bindRigPointer({ overlay, state, onJoint, onMove, setView }: PointerOptions) {
  let drag: Drag | undefined
  function local(event: PointerEvent): RigPoint {
    const rect = overlay.getBoundingClientRect()
    return { x: (event.clientX - rect.left) * width / Math.max(1, rect.width), y: (event.clientY - rect.top) * height / Math.max(1, rect.height) }
  }
  function start(event: PointerEvent) {
    const { profile, selected, view, panning } = state()
    if (drag || event.button !== 0 || !profile) return
    const point = local(event)
    if (panning) {
      drag = { pointer: event.pointerId, mode: 'pan', point, view }
    } else {
      const artwork = unprojectRigPoint(view, point)
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-joint]') : null
      const joint = rigLandmarks(profile).find(item => item.id === target?.dataset.joint)
      const id = joint?.id ?? selected
      onJoint(id)
      drag = { pointer: event.pointerId, mode: 'joint', id, dx: joint ? joint.x - artwork.x : 0, dy: joint ? joint.y - artwork.y : 0 }
      if (!joint) onMove(id, artwork.x, artwork.y)
    }
    overlay.setPointerCapture?.(event.pointerId)
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return
    const point = local(event)
    if (drag.mode === 'pan') {
      setView(panRigView(drag.view, { x: point.x - drag.point.x, y: point.y - drag.point.y }))
      return
    }
    const artwork = unprojectRigPoint(state().view, point)
    onMove(drag.id, artwork.x + drag.dx, artwork.y + drag.dy)
  }
  function end(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = undefined
  }
  overlay.addEventListener('pointerdown', start)
  overlay.addEventListener('pointermove', move)
  overlay.addEventListener('pointerup', end)
  overlay.addEventListener('pointercancel', end)
  overlay.addEventListener('lostpointercapture', end)
  return () => { drag = undefined }
}
