import { height, width } from '@/presentation/racerMotion/mesh'

export interface RigView { readonly zoom: number; readonly x: number; readonly y: number }
export interface RigPoint { readonly x: number; readonly y: number }

export const fitRigView: RigView = { zoom: 1, x: 0, y: 0 }
export const maxRigZoom = 4
export const rigZoomStep = .5

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function bounded(zoom: number, x: number, y: number): RigView {
  return { zoom, x: clamp(x, width * (1 - zoom), 0), y: clamp(y, height * (1 - zoom), 0) }
}

export function zoomRigView(zoom: number, focus: RigPoint): RigView {
  const scale = clamp(zoom, 1, maxRigZoom)
  return bounded(scale, width / 2 - focus.x * scale, height / 2 - focus.y * scale)
}

export function panRigView(view: RigView, delta: RigPoint): RigView {
  return bounded(view.zoom, view.x + delta.x, view.y + delta.y)
}

export function projectRigPoint(view: RigView, point: RigPoint): RigPoint {
  return { x: point.x * view.zoom + view.x, y: point.y * view.zoom + view.y }
}

export function unprojectRigPoint(view: RigView, point: RigPoint): RigPoint {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom }
}

export function rigImageTransform(view: RigView) {
  return `translate(${view.x / width * 100}%, ${view.y / height * 100}%) scale(${view.zoom})`
}
