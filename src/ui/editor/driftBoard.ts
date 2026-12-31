import { TAU } from '@/domain/config'
import type { DriftDrawing } from '@/domain/editor/driftDrawing'
import { nearestControlPoint, nearestSegmentIndex } from '@/domain/editor/editorGeometry'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { distance, HALF, LOT, road, type Layout } from '@/domain/race/driftLayouts'
import { context, lot, trace } from '@/presentation/driftLot'

export type DriftTool = 'draw' | 'move' | 'erase'
type Gesture = { readonly id: number; readonly tool: DriftTool; readonly index: number
  readonly start: Vector2; readonly origin: Vector2; readonly samples: Vector2[] }

const VIEW = { max: 4, hitScale: 2, radius: 26, pinStroke: 8, sampleGap: 3, tap: 8 }
const center = { x: LOT.width * HALF, y: LOT.height * HALF }
const orange = '#ff833e'

function paintCourse(surface: CanvasPattern, layout: Layout, issue: string | undefined) {
  if (!issue) {
    const path = road(layout)
    return lot(path, createDriftCourse(path, layout.laps), surface)
  }
  return (ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = surface
    ctx.fillRect(0, 0, LOT.width, LOT.height)
    ctx.lineWidth = VIEW.pinStroke
    ctx.strokeStyle = '#ff745b'
    ctx.stroke(trace(layout.points, layout.routeKind === 'circuit'))
  }
}

export function drawPins(ctx: CanvasRenderingContext2D, layout: Layout, scale: number) {
  ctx.lineWidth = VIEW.pinStroke / scale
  ctx.strokeStyle = '#fff'
  for (const [i, { x, y }] of layout.points.entries()) {
    const end = layout.routeKind === 'point-to-point' && i === layout.points.length - 1
    ctx.beginPath()
    ctx.arc(x, y, VIEW.radius / scale, 0, TAU)
    ctx.fillStyle = i === 0 ? orange : end ? '#008864' : '#122236'
    ctx.fill()
    ctx.stroke()
  }
}

function drawGesture(ctx: CanvasRenderingContext2D, gesture: Gesture, layout: Layout) {
  const { samples, index, tool } = gesture
  const last = samples.at(-1)
  if (!last || tool === 'erase') return
  const previous = layout.points.at(-1)
  const trail = tool === 'draw' && previous ? [previous, ...samples] : samples
  ctx.lineWidth = VIEW.pinStroke
  ctx.strokeStyle = orange
  if (tool === 'draw') ctx.stroke(trace(trail, false))
  else if (index !== -1) {
    const points = layout.points.map((point, i) => i === index ? last : point)
    ctx.stroke(trace(points, layout.routeKind === 'circuit'))
  }
}

function extend(points: Layout['points'], route: Layout['routeKind']) {
  const start = points[0]
  return start && route === 'circuit' ? [...points, start] : points
}

function commit(drawing: DriftDrawing, input: Gesture, event: PointerEvent, point: Vector2, zoom: number) {
  const { samples, index, start } = input
  const tap = Math.hypot(start.x - event.clientX, start.y - event.clientY) < VIEW.tap
  if (input.tool === 'draw') drawing.draw([...samples, point], zoom)
  else if (input.tool === 'erase') {
    if (tap && index >= 0) drawing.remove(index)
  } else if (index >= 0) {
    if (!tap) drawing.move(index, point)
  } else if (tap) {
    const { points, routeKind } = drawing.layout
    const segment = nearestSegmentIndex(extend(points, routeKind), point, zoom * VIEW.hitScale)
    if (segment !== -1) drawing.insert(segment, point)
  }
}

export function driftBoard(canvas: HTMLCanvasElement, surface: CanvasPattern, drawing: DriftDrawing, change: () => void) {
  const ctx = context(canvas)
  canvas.width = LOT.width
  canvas.height = LOT.height
  let tool: DriftTool = drawing.layout.points.length ? 'move' : 'draw'
  let gesture: Gesture | undefined
  let origin = center
  let scale = 1
  let paint = paintCourse(surface, drawing.layout, drawing.issue)
  let frame = 0
  const zoom = () => canvas.getBoundingClientRect().width * scale / LOT.width

  function render() {
    frame = 0
    ctx.setTransform(scale, 0, 0, scale, center.x - origin.x * scale, center.y - origin.y * scale)
    paint(ctx, center, center.x)
    drawPins(ctx, drawing.layout, Math.sqrt(scale))
    if (gesture) drawGesture(ctx, gesture, drawing.layout)
  }
  function redraw() {
    if (!frame) frame = requestAnimationFrame(render)
  }
  function refresh() {
    gesture = undefined
    paint = paintCourse(surface, drawing.layout, drawing.issue)
    change()
    redraw()
  }
  function view(next: Vector2) {
    const x = center.x / scale
    const y = center.y / scale
    origin = { x: clamp(next.x, x, LOT.width - x), y: clamp(next.y, y, LOT.height - y) }
    redraw()
  }
  function position(event: PointerEvent) {
    const bounds = canvas.getBoundingClientRect()
    return { x: clamp(origin.x + (event.clientX - bounds.left - bounds.width * HALF) / zoom(), LOT.margin, LOT.width - LOT.margin),
      y: clamp(origin.y + (event.clientY - bounds.top - bounds.height * HALF) / zoom(), LOT.margin, LOT.height - LOT.margin) }
  }
  canvas.onpointerdown = event => {
    if (gesture || event.button !== 0) return
    const point = position(event)
    const index = nearestControlPoint(drawing.layout.points, point, zoom() * VIEW.hitScale)
    gesture = { id: event.pointerId, tool, index, start: { x: event.clientX, y: event.clientY }, origin, samples: [point] }
    canvas.setPointerCapture(event.pointerId)
  }
  canvas.onpointermove = event => {
    if (event.pointerId !== gesture?.id) return
    const { start, origin: initial, samples, index } = gesture
    if (gesture.tool === 'move' && index === -1) {
      view({ x: initial.x + (start.x - event.clientX) / zoom(), y: initial.y + (start.y - event.clientY) / zoom() })
      return
    }
    const point = position(event)
    const last = samples.at(-1)
    if (!last || distance(last, point) * zoom() >= VIEW.sampleGap) samples.push(point)
    redraw()
  }
  canvas.onpointerup = event => {
    if (event.pointerId !== gesture?.id) return
    commit(drawing, gesture, event, position(event), zoom())
    refresh()
  }
  canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (event.pointerId !== gesture?.id) return
    gesture = undefined
    redraw()
  }
  render()
  return {
    refresh,
    select(next: DriftTool) { tool = next },
    zoom(factor: number) {
      scale = clamp(scale * factor, 1, VIEW.max)
      view(origin)
      return { fit: scale === 1, maximum: scale === VIEW.max }
    },
  }
}
