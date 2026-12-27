import { bindPlacementGestures } from '@/ui/components/placementGestures'

type Point = { readonly x: number; readonly y: number }
type Box = Point & { readonly width: number; readonly height: number }
type Camera = Point & { readonly zoom: number }

const MAX_ZOOM = 4
const VIEW_BOX_COMPONENT_COUNT = 4
const HALF = .5
const WHEEL_ZOOM_RATE = .002
const WHEEL_LINE_PX = 16
const KEY_ZOOM_FACTOR = 1.25
const KEY_PAN_FRACTION = .1

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function center(box: Box): Point {
  return { x: box.x + box.width * HALF, y: box.y + box.height * HALF }
}

function readBox(value: string): Box | undefined {
  const values = value.trim().split(/[\s,]+/).map(Number)
  if (values.length !== VIEW_BOX_COMPONENT_COUNT) return undefined
  const [x, y, width, height] = values
  if (x === undefined || y === undefined || width === undefined || height === undefined ||
      ![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    return undefined
  }
  return { x, y, width, height }
}

/** Include the SVG's letterboxed area so gestures follow the actual screen position. */
function fitBox(base: Box, rect: DOMRect): Box {
  const aspect = rect.width / rect.height
  const width = Math.max(base.width, base.height * aspect)
  const height = width / aspect
  const middle = center(base)
  return { x: middle.x - width * HALF, y: middle.y - height * HALF, width, height }
}

function cameraBox(fit: Box, camera: Camera): Box {
  const width = fit.width / camera.zoom
  const height = fit.height / camera.zoom
  return { x: camera.x - width * HALF, y: camera.y - height * HALF, width, height }
}

function boundedCenter(base: Box, fit: Box, visible: Box): Point {
  const middle = center(visible)
  const halfWidth = visible.width * HALF
  const halfHeight = visible.height * HALF
  return {
    x: clamp(middle.x, Math.max(base.x, fit.x + halfWidth), Math.min(base.x + base.width, fit.x + fit.width - halfWidth)),
    y: clamp(middle.y, Math.max(base.y, fit.y + halfHeight), Math.min(base.y + base.height, fit.y + fit.height - halfHeight)),
  }
}

/** The shared overview can have CSS padding outside its SVG drawing area. */
function mapRect(svg: SVGSVGElement): DOMRect {
  const rect = svg.getBoundingClientRect()
  const style = getComputedStyle(svg)
  const px = (value: string) => Number.parseFloat(value) || 0
  const left = px(style.paddingLeft) + px(style.borderLeftWidth)
  const right = px(style.paddingRight) + px(style.borderRightWidth)
  const top = px(style.paddingTop) + px(style.borderTopWidth)
  const bottom = px(style.paddingBottom) + px(style.borderBottomWidth)
  return new DOMRect(rect.left + left, rect.top + top, Math.max(0, rect.width - left - right), Math.max(0, rect.height - top - bottom))
}

function relativePoint(rect: DOMRect, point: Point): Point {
  return { x: (point.x - rect.left) / rect.width, y: (point.y - rect.top) / rect.height }
}

function moveCamera(base: Box, rect: DOMRect, camera: Camera, motion: {
  readonly from: Point
  readonly to: Point
  readonly factor: number
}): Camera {
  if (!rect.width || !rect.height) return camera
  const zoom = clamp(camera.zoom * motion.factor, 1, MAX_ZOOM)
  if (zoom === 1) return { ...center(base), zoom }
  const fit = fitBox(base, rect)
  const previous = cameraBox(fit, camera)
  const from = relativePoint(rect, motion.from)
  const to = relativePoint(rect, motion.to)
  const width = fit.width / zoom
  const height = fit.height / zoom
  const next = {
    x: previous.x + from.x * previous.width - to.x * width,
    y: previous.y + from.y * previous.height - to.y * height,
    width, height,
  }
  return { ...boundedCenter(base, fit, next), zoom }
}

function wheelFactor(event: WheelEvent, rect: DOMRect): number {
  const multiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX
    : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? rect.height : 1
  return Math.exp(-event.deltaY * multiplier * WHEEL_ZOOM_RATE)
}

function keyboardMotion(key: string, rect: DOMRect) {
  const from = { x: rect.left + rect.width * HALF, y: rect.top + rect.height * HALF }
  const dx = rect.width * KEY_PAN_FRACTION
  const dy = rect.height * KEY_PAN_FRACTION
  const offsets: Record<string, Point> = {
    ArrowLeft: { x: dx, y: 0 }, ArrowRight: { x: -dx, y: 0 },
    ArrowUp: { x: 0, y: dy }, ArrowDown: { x: 0, y: -dy },
  }
  const offset = offsets[key]
  if (offset) return { from, to: { x: from.x + offset.x, y: from.y + offset.y }, factor: 1 }
  if (key === '+' || key === '=') return { from, to: from, factor: KEY_ZOOM_FACTOR }
  if (key === '-') return { from, to: from, factor: 1 / KEY_ZOOM_FACTOR }
  return undefined
}

/** Local map-only camera; do not mutate track geometry or start a render loop. */
export function attachTrackMapGestures(
  svg: SVGSVGElement, stage: HTMLElement, onChanged: (isZoomed: boolean) => void = () => {},
): { reset: () => void; destroy: () => void } {
  const original = svg.getAttribute('viewBox') ?? ''
  const parsed = readBox(original)
  // A malformed preview must not prevent configuring or starting the race.
  if (!parsed) {
    console.warn('Track map has an invalid viewBox. Map gestures unavailable.')
    return { reset: () => {}, destroy: () => {} }
  }
  const base = parsed
  const initial = { ...center(base), zoom: 1 }
  let camera: Camera = initial

  function render(next: Camera): void {
    const wasZoomed = camera.zoom > 1
    camera = next
    const rect = mapRect(svg)
    if (camera.zoom === 1 || !rect.width || !rect.height) svg.setAttribute('viewBox', original)
    else {
      const box = cameraBox(fitBox(base, rect), camera)
      svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`)
    }
    if (wasZoomed !== (camera.zoom > 1)) onChanged(camera.zoom > 1)
  }
  const gestures = bindPlacementGestures({
    stage, read: () => camera, preview: render,
    enabled: () => !stage.hidden,
    canStart: (event, first) => {
      const inside = event.target instanceof Node && svg.contains(event.target)
      if (inside && first && event.pointerType === 'mouse') svg.focus({ preventScroll: true })
      return inside
    },
    move: (baseline, now) => moveCamera(base, mapRect(svg), baseline.placement, {
      from: baseline.center,
      to: now.center,
      factor: baseline.distance > 0 ? now.distance / baseline.distance : 1,
    }),
  })

  function reset(): void {
    gestures.reset()
    render(initial)
  }

  function wheel(event: WheelEvent): void {
    if (!event.deltaY) return
    const rect = mapRect(svg)
    if (!rect.width || !rect.height) return
    event.preventDefault()
    gestures.reset()
    const point = { x: event.clientX, y: event.clientY }
    render(moveCamera(base, rect, camera, { from: point, to: point, factor: wheelFactor(event, rect) }))
  }

  function keyboard(event: KeyboardEvent): void {
    if (event.key === '0' || event.key === 'Home') reset()
    else {
      const rect = mapRect(svg)
      const motion = keyboardMotion(event.key, rect)
      if (!motion) return
      gestures.reset()
      render(moveCamera(base, rect, camera, motion))
    }
    event.preventDefault()
    event.stopPropagation()
  }

  svg.setAttribute('tabindex', '0')
  svg.setAttribute('aria-description', 'Drag to pan. Pinch or use the mouse wheel to zoom. Use arrow keys, plus, minus or zero to fit.')
  svg.addEventListener('wheel', wheel, { passive: false })
  svg.addEventListener('keydown', keyboard)
  const stopObserving = resetOnResize(svg, reset)
  return {
    reset,
    destroy: () => {
      gestures.dispose()
      stopObserving()
      svg.removeEventListener('wheel', wheel)
      svg.removeEventListener('keydown', keyboard)
      render(initial)
    },
  }
}

function resetOnResize(svg: SVGSVGElement, reset: () => void): () => void {
  let previous = mapRect(svg)
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
    const rect = mapRect(svg)
    if (!rect.width || !rect.height) return
    const changed = rect.width !== previous.width || rect.height !== previous.height
    previous = rect
    if (changed) reset()
  })
  observer?.observe(svg)
  return () => observer?.disconnect()
}
