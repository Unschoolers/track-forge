import { button, createUiSurface, element } from '@/ui/dom'
import { height, width } from '@/presentation/racerMotion/mesh'
import { rigLandmarks, type RigLandmark, type RigProfile } from '@/presentation/racerMotion/rigEditing'

const labels = {
  hip: 'Hip', neck: 'Neck', head: 'Head', hair: 'Hair', reach: 'Reaching arm',
  prop: 'Other arm / prop', eye0: 'Eye 1', eye1: 'Eye 2',
} satisfies Record<RigLandmark, string>
export const jointLabel = (id: RigLandmark) => labels[id]
const links: readonly (readonly [RigLandmark, RigLandmark])[] = [
  ['hip', 'neck'], ['neck', 'head'], ['head', 'hair'], ['neck', 'reach'],
  ['neck', 'prop'], ['head', 'eye0'], ['head', 'eye1'],
]

function createHandles(overlay: HTMLElement, onJoint: (id: RigLandmark) => void) {
  const handles = new Map<RigLandmark, HTMLButtonElement>()
  for (const id of Object.keys(labels) as RigLandmark[]) {
    const handle = button('', `racer-rig-${id}`, () => onJoint(id), 'racer-rig-joint')
    handle.setAttribute('aria-label', labels[id])
    handle.dataset.joint = id
    overlay.append(handle)
    handles.set(id, handle)
  }
  return handles
}

export function createRacerRigStage(onJoint: (id: RigLandmark) => void, onMove: (id: RigLandmark, x: number, y: number) => void, onTap: () => void) {
  const root = createUiSurface('div', 'racer-rig-stage', 'artwork')
  const image = element('img', 'racer-rig-image')
  image.alt = 'Racer artwork'
  image.draggable = false
  const canvas = element('canvas', 'racer-rig-canvas')
  canvas.setAttribute('aria-label', 'Animated racer preview')
  canvas.hidden = true
  canvas.addEventListener('click', onTap)
  const overlay = element('div', 'racer-rig-overlay')
  const bones = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  bones.setAttribute('viewBox', `0 0 ${width} ${height}`)
  bones.setAttribute('preserveAspectRatio', 'none')
  bones.setAttribute('aria-hidden', 'true')
  const lines = links.map(([from, to]) => {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    bones.append(line)
    return { from, to, line }
  })
  overlay.append(bones)
  const handles = createHandles(overlay, onJoint)
  let profile: RigProfile | undefined
  let selected: RigLandmark = 'head'
  let drag: { pointer: number; id: RigLandmark; dx: number; dy: number } | undefined

  function local(event: PointerEvent) {
    const rect = overlay.getBoundingClientRect()
    return { x: (event.clientX - rect.left) * width / Math.max(1, rect.width), y: (event.clientY - rect.top) * height / Math.max(1, rect.height) }
  }
  function start(event: PointerEvent) {
    if (drag || event.button !== 0 || !profile) return
    const point = local(event)
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-joint]') : null
    const joint = rigLandmarks(profile).find(item => item.id === target?.dataset.joint)
    const id = joint?.id ?? selected
    onJoint(id)
    drag = { pointer: event.pointerId, id, dx: joint ? joint.x - point.x : 0, dy: joint ? joint.y - point.y : 0 }
    overlay.setPointerCapture?.(event.pointerId)
    if (!joint) onMove(id, point.x, point.y)
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return
    const { x, y } = local(event)
    onMove(drag.id, x + drag.dx, y + drag.dy)
  }
  function end(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = undefined
  }
  overlay.addEventListener('pointerdown', start)
  overlay.addEventListener('pointermove', move)
  overlay.addEventListener('pointerup', end)
  overlay.addEventListener('pointercancel', end)
  overlay.addEventListener('lostpointercapture', end)
  root.append(image, canvas, overlay)

  function render(value: RigProfile, active: RigLandmark) {
    profile = value; selected = active
    const points = new Map(rigLandmarks(value).map(point => [point.id, point]))
    for (const [id, handle] of handles) {
      const point = points.get(id)
      handle.hidden = !point
      if (!point) continue
      handle.style.left = `${point.x / width * 100}%`
      handle.style.top = `${point.y / height * 100}%`
      handle.setAttribute('aria-pressed', String(id === active))
    }
    for (const { from, to, line } of lines) {
      const a = points.get(from), b = points.get(to)
      line.style.display = a && b ? '' : 'none'
      if (!a || !b) continue
      line.setAttribute('x1', String(a.x)); line.setAttribute('y1', String(a.y))
      line.setAttribute('x2', String(b.x)); line.setAttribute('y2', String(b.y))
    }
  }
  return { root, image, canvas, render, preview: (playing: boolean) => {
    drag = undefined
    image.hidden = overlay.hidden = playing
    canvas.hidden = !playing
  } }
}
