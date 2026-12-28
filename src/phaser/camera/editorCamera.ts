import { clamp } from '@/domain/geometry/math'
import { MAX_ROAD_CONTROL_LENGTH } from '@/domain/track/roadLength'
import type { Vector2 } from '@/domain/model'
export interface EditorCamera {
  x: number
  y: number
  zoom: number
}
import type { EditorCameraAction } from '@/domain/editor/editorGeometry'

/** Absolute safety bounds; fit may need to exceed the manual zoom-out range for imported tracks. */
export const EDITOR_ZOOM_LIMITS = {
  minimum: 0.00001,
  maximum: 2.7,
} as const

// One viewport can show at most a quarter of the supported road budget per axis.
// This prevents empty editor views from expanding into effectively unbounded maps.
const MANUAL_VIEW_SPAN = MAX_ROAD_CONTROL_LENGTH / 4
const SELECTION_MARGIN = 6

interface ViewportArea {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

export interface EditorViewport {
  readonly width: number
  readonly height: number
  readonly coveredAreas?: readonly ViewportArea[]
}

function trackBounds(points: readonly Vector2[]) {
  let minimumX = Infinity
  let maximumX = -Infinity
  let minimumY = Infinity
  let maximumY = -Infinity
  for (const { x, y } of points) {
    minimumX = Math.min(minimumX, x)
    maximumX = Math.max(maximumX, x)
    minimumY = Math.min(minimumY, y)
    maximumY = Math.max(maximumY, y)
  }
  return {
    x: (minimumX + maximumX) / 2,
    y: (minimumY + maximumY) / 2,
    width: Math.max(300, maximumX - minimumX + 180),
    height: Math.max(420, maximumY - minimumY + 220),
  }
}

function appendBandGaps(
  areas: ViewportArea[],
  controls: readonly ViewportArea[],
  band: ViewportArea,
): void {
  const { top, bottom, right: rightEdge } = band
  let left = band.left
  for (const control of controls) {
    if (control.bottom <= top || control.top >= bottom) continue
    const right = Math.min(control.left, rightEdge)
    if (right > left) areas.push({ left, right, top, bottom })
    left = Math.max(left, control.right)
  }
  if (rightEdge > left) areas.push({ left, right: rightEdge, top, bottom })
}

function clearFitAreas(viewport: EditorViewport, coveredAreas: readonly ViewportArea[], margin: number): readonly ViewportArea[] {
  const horizontalMargin = Math.min(margin, viewport.width / 4)
  const rightEdge = viewport.width - horizontalMargin
  const topEdge = Math.min(margin, viewport.height / 4)
  const bottomEdge = viewport.height - topEdge
  const controls = [...coveredAreas].sort((a, b) => a.left - b.left)
  const tops = new Set([topEdge])
  const bottoms = new Set([bottomEdge])
  for (const area of controls) {
    if (area.bottom > topEdge && area.bottom < bottomEdge) tops.add(area.bottom)
    if (area.top > topEdge && area.top < bottomEdge) bottoms.add(area.top)
  }

  // For each band between control edges, keep the horizontal gaps clear of controls.
  const areas: ViewportArea[] = []
  for (const top of tops) {
    for (const bottom of bottoms) {
      if (bottom <= top) continue
      appendBandGaps(areas, controls, { left: horizontalMargin, right: rightEdge, top, bottom })
    }
  }
  return areas
}

function trackFitAreas(viewport: EditorViewport): readonly ViewportArea[] {
  const controls = viewport.coveredAreas
  const areas = controls?.length ? clearFitAreas(viewport, controls, 8) : []
  const margin = Math.min(80, viewport.height / 4)
  return areas.length ? areas : [{ left: 0, right: viewport.width, top: margin, bottom: viewport.height - margin }]
}

function cameraForArea(center: Vector2, viewport: EditorViewport, area: ViewportArea, zoom: number): EditorCamera {
  return {
    x: center.x + (viewport.width - area.left - area.right) / (2 * zoom),
    y: center.y + (viewport.height - area.top - area.bottom) / (2 * zoom),
    zoom,
  }
}

export function fitEditorCamera(
  points: readonly Vector2[],
  viewport: EditorViewport,
): EditorCamera {
  if (points.length === 0) return { x: 0, y: 0, zoom: 1 }
  const bounds = trackBounds(points)
  let best: EditorCamera = { x: bounds.x, y: bounds.y, zoom: 1 }
  let bestScale = 0
  for (const area of trackFitAreas(viewport)) {
    const scale = Math.min((area.right - area.left) / bounds.width, (area.bottom - area.top) / bounds.height)
    if (scale > bestScale) {
      best = cameraForArea(bounds, viewport, area, clamp(scale, EDITOR_ZOOM_LIMITS.minimum, 1))
      bestScale = scale
    }
  }
  return best
}

function selectionClearsControls(position: Vector2, radius: number, viewport: EditorViewport, controls: readonly ViewportArea[]): boolean {
  const left = position.x - radius, right = position.x + radius
  const top = position.y - radius, bottom = position.y + radius
  return left >= 0 && right <= viewport.width && top >= 0 && bottom <= viewport.height &&
    !controls.some(control => left < control.right && right > control.left && top < control.bottom && bottom > control.top)
}

function nearestSelectionPosition(position: Vector2, radius: number, areas: readonly ViewportArea[]): Vector2 | undefined {
  let nearest: Vector2 | undefined
  let nearestDistance = Infinity
  let largest: ViewportArea | undefined
  let largestSize = 0
  for (const area of areas) {
    const width = area.right - area.left, height = area.bottom - area.top
    if (width * height > largestSize) {
      largest = area
      largestSize = width * height
    }
    if (width < radius * 2 || height < radius * 2) continue
    const x = clamp(position.x, area.left + radius, area.right - radius)
    const y = clamp(position.y, area.top + radius, area.bottom - radius)
    const distance = (position.x - x) ** 2 + (position.y - y) ** 2
    if (distance < nearestDistance) {
      nearest = { x, y }
      nearestDistance = distance
    }
  }
  return nearest ?? (largest && { x: (largest.left + largest.right) / 2, y: (largest.top + largest.bottom) / 2 })
}

/** Keep the inspected scenery clear of the HUD with the smallest possible pan. */
export function revealEditorSelection(camera: EditorCamera, viewport: EditorViewport, center: Vector2, worldRadius: number): EditorCamera {
  const controls = viewport.coveredAreas
  if (!controls?.length) return camera
  const { zoom } = camera
  const position = {
    x: (center.x - camera.x) * zoom + viewport.width / 2,
    y: (center.y - camera.y) * zoom + viewport.height / 2,
  }
  const radius = worldRadius * zoom + SELECTION_MARGIN
  if (selectionClearsControls(position, radius, viewport, controls)) return camera
  const target = nearestSelectionPosition(position, radius, clearFitAreas(viewport, controls, 0))
  if (!target || (target.x === position.x && target.y === position.y)) return camera
  return { x: camera.x + (position.x - target.x) / zoom, y: camera.y + (position.y - target.y) / zoom, zoom }
}

/** Manual zoom-out has a fixed world-space floor; Fit track can go further for existing maps. */
export function minimumEditorManualZoom(viewport: Pick<EditorViewport, 'width' | 'height'>): number {
  return clamp(
    Math.max(1, viewport.width, viewport.height) / MANUAL_VIEW_SPAN,
    EDITOR_ZOOM_LIMITS.minimum,
    EDITOR_ZOOM_LIMITS.maximum,
  )
}

/** Preserve the current scale when a legacy/imported track was fitted beyond the manual floor. */
export function minimumEditorZoomOut(cameraZoom: number, viewport: Pick<EditorViewport, 'width' | 'height'>): number {
  return Math.min(cameraZoom, minimumEditorManualZoom(viewport))
}

export function applyEditorCameraAction(
  camera: EditorCamera,
  action: EditorCameraAction,
  points: readonly Vector2[],
  viewport: EditorViewport,
): EditorCamera {
  if (typeof action === 'object') return action.position ? fitEditorCamera([action.position], viewport) : camera
  if (action === 'fit') return fitEditorCamera(points, viewport)
  const zoom = clamp(
    camera.zoom * (action === 'zoom-in' ? 1.2 : 1 / 1.2),
    minimumEditorZoomOut(camera.zoom, viewport),
    EDITOR_ZOOM_LIMITS.maximum,
  )
  // Reaching the floor must not unexpectedly recenter a manually panned view.
  if (action === 'zoom-out' && zoom === camera.zoom) return camera
  const next = { ...camera, zoom }
  if (action === 'zoom-in' || points.length === 0 || zoom > 1) return next
  return nearestUncoveredView(next, points, viewport)
}

function nearestUncoveredView(camera: EditorCamera, points: readonly Vector2[], viewport: EditorViewport): EditorCamera {
  const { zoom } = camera
  let nearest = camera

  const bounds = trackBounds(points)
  let nearestDistance = Infinity
  for (const area of trackFitAreas(viewport)) {
    const xRoom = ((area.right - area.left) / zoom - bounds.width) / 2
    const yRoom = ((area.bottom - area.top) / zoom - bounds.height) / 2
    if (xRoom < 0 || yRoom < 0) continue
    const center = cameraForArea(bounds, viewport, area, zoom)
    const x = clamp(camera.x, center.x - xRoom, center.x + xRoom)
    const y = clamp(camera.y, center.y - yRoom, center.y + yRoom)
    const distance = (camera.x - x) ** 2 + (camera.y - y) ** 2
    if (distance < nearestDistance) {
      nearest = { x, y, zoom }
      nearestDistance = distance
    }
    if (distance === 0) break
  }
  return nearest
}

/** The editor camera is centered and unrotated. Use its current authoritative
 * pose, not Phaser's matrix from the previous render, during pointer events. */
export function editorScreenToWorld(point: Vector2, camera: EditorCamera, viewport: Pick<EditorViewport, 'width' | 'height'>): Vector2 {
  return {
    x: camera.x + (point.x - viewport.width / 2) / camera.zoom,
    y: camera.y + (point.y - viewport.height / 2) / camera.zoom,
  }
}
