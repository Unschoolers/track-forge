import { button, createUiSurface, element } from '@/ui/dom'
import { height, width } from '@/presentation/racerMotion/mesh'
import { editPoint, findRigLayer, layerEditPoints, type LayerEditPoint, type LayerEditSelection } from '@/presentation/racerMotion/layeredRigEditing'
import type { LayeredRigManifest, LayeredRigPoint } from '@/presentation/racerMotion/layeredRigFormat'
import { createZoomControls } from './racerRigStage'
import { fitRigView, panRigView, projectRigPoint, rigImageTransform, unprojectRigPoint, zoomRigView, type RigView } from './racerRigViewport'

interface StageState { readonly manifest: LayeredRigManifest; readonly selection: LayerEditSelection; readonly playing: boolean }
interface StageActions {
  readonly select: (id: string) => void
  readonly move: (point: LayeredRigPoint) => void
  readonly tap: () => void
}
const SVG_NS = 'http://www.w3.org/2000/svg'
const PERCENT = 100
const DEFAULT_CENTER = { x: width / 2, y: height / 2 }
const labels: Readonly<Record<string, string>> = {
  leftEye: 'LE', rightEye: 'RE', leftChest: 'LB', rightChest: 'RB', nose: 'N', mouth: 'M',
  head: 'HD', neck: 'NK', waist: 'W', sternum: 'ST', leftShoulder: 'LS', rightShoulder: 'RS',
  crown: 'CR', sideHair: 'SH', backHair: 'BH', longHair: 'LH', hip: 'HP',
}
const reference = (manifest: LayeredRigManifest, point: LayeredRigPoint) => ({
  x: point.x * width / manifest.source.width, y: point.y * height / manifest.source.height,
})
const sourcePoint = (manifest: LayeredRigManifest, point: LayeredRigPoint) => ({
  x: point.x * manifest.source.width / width, y: point.y * manifest.source.height / height,
})
function code(id: string) {
  if (id === 'pivot') return 'P'
  if (id === 'placement') return '✥'
  if (id.startsWith('vertex:')) return ''
  const joint = id.replace('joint:', '')
  return labels[joint] ?? joint.slice(0, 2).toUpperCase()
}
function project(state: StageState, view: RigView, point: LayeredRigPoint) {
  return projectRigPoint(view, reference(state.manifest, point))
}
function focusPoint(state: StageState) {
  const layer = findRigLayer(state.manifest, state.selection.layerId)
  const center = { x: layer.x + layer.width / 2, y: layer.y + layer.height / 2 }
  return reference(state.manifest, state.selection.mode === 'placement' ? center : editPoint(state.manifest, state.selection))
}
function pathPoint(p: LayeredRigPoint) { return `${p.x} ${p.y}` }
function outline(state: StageState, view: RigView): string {
  const layer = findRigLayer(state.manifest, state.selection.layerId)
  if (state.selection.mode !== 'mesh') {
    const a = project(state, view, layer), b = project(state, view, { x: layer.x + layer.width, y: layer.y + layer.height })
    return `M${a.x} ${a.y}H${b.x}V${b.y}H${a.x}Z`
  }
  const points = layerEditPoints(layer, 'mesh').map(point => project(state, view, point))
  return layer.mesh.triangles.map(([a, b, c]) => {
    const pa = points[a], pb = points[b], pc = points[c]
    return pa && pb && pc ? `M${pathPoint(pa)}L${pathPoint(pb)}L${pathPoint(pc)}Z` : ''
  }).join(' ')
}
function createLayerOverlay(overlay: HTMLElement, select: (id: string) => void) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  const mesh = document.createElementNS(SVG_NS, 'path')
  mesh.classList.add('layered-rig-mesh')
  const dots = document.createElementNS(SVG_NS, 'path')
  dots.classList.add('layered-rig-vertices')
  svg.append(mesh, dots)
  const handles = element('div', 'layered-rig-handles')
  overlay.append(svg, handles)
  function render(state: StageState, view: RigView) {
    mesh.setAttribute('d', outline(state, view))
    const layer = findRigLayer(state.manifest, state.selection.layerId)
    const points = layerEditPoints(layer, state.selection.mode)
    const editingMesh = state.selection.mode === 'mesh'
    dots.setAttribute('d', editingMesh ? points.map(point => `M${pathPoint(project(state, view, point))}h0`).join('') : '')
    const visible = editingMesh ? [editPoint(state.manifest, state.selection)] : points
    handles.replaceChildren(...visible.map(point => makeHandle(state, view, point, select)))
  }
  return { render }
}
function makeHandle(state: StageState, view: RigView, point: LayerEditPoint, select: (id: string) => void) {
  const handle = button('', 'layered-rig-point', () => select(point.id), 'racer-rig-joint')
  handle.dataset.layerPoint = point.id
  handle.setAttribute('aria-label', point.label)
  handle.setAttribute('aria-pressed', String(point.id === state.selection.pointId))
  const p = point.id === 'placement' ? projectRigPoint(view, focusPoint(state)) : project(state, view, point)
  handle.style.left = `${p.x / width * PERCENT}%`
  handle.style.top = `${p.y / height * PERCENT}%`
  handle.hidden = p.x < 0 || p.y < 0 || p.x > width || p.y > height
  const dot = element('span', 'racer-rig-dot', code(point.id))
  dot.setAttribute('aria-hidden', 'true')
  handle.append(dot)
  return handle
}
type Drag = { readonly pointer: number; readonly view: RigView; readonly start: LayeredRigPoint; readonly original?: LayeredRigPoint }
interface PointerOptions {
  readonly overlay: HTMLElement
  readonly state: () => StageState | undefined
  readonly view: () => RigView
  readonly panning: () => boolean
  readonly setView: (view: RigView) => void
  readonly actions: StageActions
}
function nearestPoint(state: StageState, location: LayeredRigPoint): LayerEditPoint {
  const layer = findRigLayer(state.manifest, state.selection.layerId)
  const points = layerEditPoints(layer, state.selection.mode)
  return points.reduce((nearest, next) => Math.hypot(next.x - location.x, next.y - location.y) < Math.hypot(nearest.x - location.x, nearest.y - location.y) ? next : nearest,
    editPoint(state.manifest, state.selection))
}
function bindLayerPointer(options: PointerOptions) {
  const { overlay, state, view, panning, setView, actions } = options
  let drag: Drag | undefined
  function local(event: PointerEvent) {
    const rect = overlay.getBoundingClientRect()
    return { x: (event.clientX - rect.left) * width / Math.max(1, rect.width), y: (event.clientY - rect.top) * height / Math.max(1, rect.height) }
  }
  function start(event: PointerEvent) {
    const active = state()
    if (!active || active.playing || drag || event.button !== 0) return
    const start = local(event), initialView = view()
    if (panning()) drag = { pointer: event.pointerId, view: initialView, start }
    else {
      const at = sourcePoint(active.manifest, unprojectRigPoint(initialView, start))
      // Overlapping 44px hit areas must not mask a nearer mesh crossing or joint.
      const selected = nearestPoint(active, at)
      drag = { pointer: event.pointerId, view: initialView, start, original: selected }
      actions.select(selected.id)
    }
    overlay.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  function move(event: PointerEvent) {
    const active = state()
    if (!active || !drag || drag.pointer !== event.pointerId) return
    const p = local(event)
    const delta = { x: p.x - drag.start.x, y: p.y - drag.start.y }
    if (!drag.original) { setView(panRigView(drag.view, delta)); return }
    const source = sourcePoint(active.manifest, { x: delta.x / drag.view.zoom, y: delta.y / drag.view.zoom })
    actions.move({ x: drag.original.x + source.x, y: drag.original.y + source.y })
  }
  function end(event: PointerEvent) { if (drag?.pointer === event.pointerId) drag = undefined }
  overlay.addEventListener('pointerdown', start)
  overlay.addEventListener('pointermove', move)
  overlay.addEventListener('pointerup', end)
  overlay.addEventListener('pointercancel', end)
  overlay.addEventListener('lostpointercapture', end)
  return () => { drag = undefined }
}
export function createLayeredRigStage(actions: StageActions) {
  const root = createUiSurface('div', 'racer-rig-stage layered-rig-stage', 'artwork')
  const canvas = element('canvas', 'racer-rig-canvas')
  canvas.setAttribute('aria-label', 'Layered racer preview')
  canvas.addEventListener('click', actions.tap)
  const overlay = element('div', 'racer-rig-overlay')
  const markers = createLayerOverlay(overlay, actions.select)
  root.append(canvas, overlay)
  let current: StageState | undefined
  let view = fitRigView, panning = false
  function draw() {
    canvas.style.transform = current?.playing ? '' : rigImageTransform(view)
    overlay.classList.toggle('racer-rig-overlay--pan', panning)
    if (current && !current.playing) markers.render(current, view)
    overlay.hidden = zoom.root.hidden = current?.playing ?? false
    zoom.render(view, panning)
  }
  function setView(value: RigView) { view = value; if (view.zoom === 1) panning = false; draw() }
  function center(value: number) {
    const focus = current ? focusPoint(current) : DEFAULT_CENTER
    setView(zoomRigView(value, focus))
  }
  const cancel = bindLayerPointer({ overlay, state: () => current, view: () => view, panning: () => panning, setView, actions })
  function reset() { cancel(); setView(fitRigView) }
  const zoom = createZoomControls(delta => { cancel(); center(view.zoom + delta) }, reset, () => { cancel(); panning = !panning; draw() }, 'layered-rig')
  return {
    root, canvas, controls: zoom.root, reset,
    focus() { if (view.zoom > 1) center(view.zoom) },
    render(state: StageState) {
      if (state.playing) cancel()
      current = state
      root.style.setProperty('--rig-aspect', String(state.manifest.source.width / state.manifest.source.height))
      draw()
    },
  }
}
