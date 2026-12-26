import { button, createUiSurface, element } from '@/ui/dom'
import { height, width } from '@/presentation/racerMotion/mesh'
import { rigLandmarks, type RigLandmark, type RigProfile } from '@/presentation/racerMotion/rigEditing'
import { createRigMarkers } from './racerRigMarkers'
import { bindRigPointer } from './racerRigPointer'
import { fitRigView, maxRigZoom, rigImageTransform, rigZoomStep, zoomRigView, type RigView } from './racerRigViewport'

export function createZoomControls(zoomBy: (delta: number) => void, reset: () => void, togglePan: () => void, prefix = 'racer-rig') {
  const root = createUiSurface('div', 'racer-rig-zoom')
  const minus = button('−', `${prefix}-zoom-out`, () => zoomBy(-rigZoomStep), 'tf-menu-action')
  minus.setAttribute('aria-label', 'Zoom out')
  const value = element('output', 'racer-rig-zoom-value', '100%')
  const plus = button('+', `${prefix}-zoom-in`, () => zoomBy(rigZoomStep), 'tf-menu-action')
  plus.setAttribute('aria-label', 'Zoom in')
  const fit = button('Fit', `${prefix}-zoom-fit`, reset, 'tf-menu-action')
  const pan = button('Pan', `${prefix}-pan`, togglePan, 'tf-menu-action')
  pan.setAttribute('aria-label', 'Pan artwork')
  root.append(minus, value, plus, fit, pan)
  return {
    root, render: (view: RigView, panning: boolean) => {
      value.textContent = `${Math.round(view.zoom * 100)}%`
      minus.disabled = fit.disabled = pan.disabled = view.zoom === 1
      plus.disabled = view.zoom === maxRigZoom
      pan.setAttribute('aria-pressed', String(panning))
    },
  }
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
  const markers = createRigMarkers(overlay, onJoint)
  root.append(image, canvas, overlay)
  let profile: RigProfile | undefined
  let selected: RigLandmark = 'head'
  let view = fitRigView
  let panning = false

  function draw() {
    image.style.transform = rigImageTransform(view)
    overlay.classList.toggle('racer-rig-overlay--pan', panning)
    if (profile) markers.render(profile, selected, view)
    zoom.render(view, panning)
  }
  function setView(value: RigView) {
    view = value
    if (view.zoom === 1) panning = false
    draw()
  }
  function center(zoomLevel: number) {
    const point = profile && rigLandmarks(profile).find(item => item.id === selected)
    setView(zoomRigView(zoomLevel, point ?? { x: width / 2, y: height / 2 }))
  }
  const cancelDrag = bindRigPointer({ overlay, state: () => ({ profile, selected, view, panning }), onJoint, onMove, setView })
  function resetView() { cancelDrag(); setView(fitRigView) }
  const zoom = createZoomControls(delta => { cancelDrag(); center(view.zoom + delta) }, resetView, () => {
    cancelDrag(); panning = !panning; draw()
  })
  function render(value: RigProfile, active: RigLandmark) {
    profile = value; selected = active; draw()
  }
  return {
    root, image, canvas, controls: zoom.root, render, resetView,
    focus: () => { if (view.zoom > 1) center(view.zoom) },
    preview: (playing: boolean) => {
      cancelDrag()
      image.hidden = overlay.hidden = zoom.root.hidden = playing
      canvas.hidden = !playing
    },
  }
}

