import { button, element } from '@/ui/dom'
import { height, width } from '@/presentation/racerMotion/mesh'
import { rigLandmarks, type RigLandmark, type RigProfile } from '@/presentation/racerMotion/rigEditing'
import { projectRigPoint, type RigView } from './racerRigViewport'

const labels = {
  hip: ['HP', 'Hip'], neck: ['NK', 'Neck'], head: ['HD', 'Head'], hair: ['HR', 'Hair'],
  reach: ['RA', 'Reaching arm'], prop: ['OA', 'Other arm / prop'],
  eye0: ['LE', 'Left eye'], eye1: ['RE', 'Right eye'],
  chest0: ['LB', 'Left chest'], chest1: ['RB', 'Right chest'],
} as const satisfies Record<RigLandmark, readonly [string, string]>

export function jointName(id: RigLandmark, eyes = 2, chest = 2) {
  if (id === 'eye0' && eyes === 1) return 'Visible eye'
  if (id === 'chest0' && chest === 1) return 'Chest'
  return labels[id][1]
}
export function jointCode(id: RigLandmark, eyes = 2, chest = 2) {
  if (id === 'eye0' && eyes === 1) return 'E'
  if (id === 'chest0' && chest === 1) return 'B'
  return labels[id][0]
}

const links: readonly (readonly [RigLandmark, RigLandmark])[] = [
  ['hip', 'neck'], ['neck', 'head'], ['head', 'hair'], ['neck', 'reach'],
  ['neck', 'prop'], ['head', 'eye0'], ['head', 'eye1'],
  ['neck', 'chest0'], ['neck', 'chest1'],
]
const svgNamespace = 'http://www.w3.org/2000/svg'

function createHandles(overlay: HTMLElement, onJoint: (id: RigLandmark) => void) {
  const handles = new Map<RigLandmark, { handle: HTMLButtonElement; dot: HTMLElement }>()
  for (const id of Object.keys(labels) as RigLandmark[]) {
    const handle = button('', `racer-rig-${id}`, () => onJoint(id), 'racer-rig-joint')
    handle.dataset.joint = id
    const dot = element('span', 'racer-rig-dot')
    dot.setAttribute('aria-hidden', 'true')
    handle.append(dot); overlay.append(handle)
    handles.set(id, { handle, dot })
  }
  return handles
}

export function createRigMarkers(overlay: HTMLElement, onJoint: (id: RigLandmark) => void) {
  const bones = document.createElementNS(svgNamespace, 'svg')
  bones.setAttribute('viewBox', `0 0 ${width} ${height}`)
  bones.setAttribute('preserveAspectRatio', 'none')
  bones.setAttribute('aria-hidden', 'true')
  const lines = links.map(([from, to]) => {
    const line = document.createElementNS(svgNamespace, 'line')
    bones.append(line)
    return { from, to, line }
  })
  overlay.append(bones)
  const handles = createHandles(overlay, onJoint)
  return {
    render(profile: RigProfile, active: RigLandmark, view: RigView) {
      const eyeCount = profile.rig.eyes.length
      const chestCount = profile.rig.chest?.length ?? 0
      const points = new Map(rigLandmarks(profile).map(point => [point.id, projectRigPoint(view, point)]))
      for (const [id, { handle, dot }] of handles) {
        const point = points.get(id)
        handle.hidden = !point || point.x < 0 || point.x > width || point.y < 0 || point.y > height
        if (!point) continue
        handle.style.left = `${point.x / width * 100}%`
        handle.style.top = `${point.y / height * 100}%`
        const name = jointName(id, eyeCount, chestCount)
        handle.setAttribute('aria-label', name)
        handle.setAttribute('aria-pressed', String(id === active))
        dot.textContent = jointCode(id, eyeCount, chestCount)
      }
      for (const { from, to, line } of lines) {
        const a = points.get(from), b = points.get(to)
        line.style.display = a && b ? '' : 'none'
        if (!a || !b) continue
        line.setAttribute('x1', String(a.x)); line.setAttribute('y1', String(a.y))
        line.setAttribute('x2', String(b.x)); line.setAttribute('y2', String(b.y))
      }
    },
  }
}
