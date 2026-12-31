import type { Vector2 } from '@/domain/model'
import { renderDriftLot } from '@/ui/driftEditor'
import { TAU } from '@/domain/config'
import { LOT, circuit, distance, overlaps, validLayout, road, sprint, type Layout } from '@/domain/race/driftLayouts'
import { context } from '@/presentation/driftLot'

const { width: WIDTH, height: HEIGHT, margin } = LOT
const GRAB_RADIUS = 86
const VIEW = { radius: 26, pinStroke: 8 }
const orange = '#ff833e'


function pointAt(canvas: HTMLCanvasElement, event: PointerEvent) {
  const area = canvas.getBoundingClientRect()
  return { x: Math.max(margin, Math.min(WIDTH - margin, (event.clientX - area.left) * WIDTH / area.width)),
    y: Math.max(margin, Math.min(HEIGHT - margin, (event.clientY - area.top) * HEIGHT / area.height)) }
}

export function editor(canvas: HTMLCanvasElement, surface: CanvasPattern, hint: HTMLElement, initial = sprint) {
  const ctx = context(canvas)
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const layouts = { sprint, circuit }
  let key: keyof typeof layouts = initial.routeKind === 'circuit' ? 'circuit' : 'sprint'
  layouts[key] = initial
  let selected = -1

  function show() {
    const current = layouts[key]
    if (!current.points.length) return
    const course = renderDriftLot(ctx, surface, current)
    drawPins(ctx, current, 1)
    const format = current.routeKind === 'circuit' ? `${current.laps} lap${current.laps === 1 ? '' : 's'}` : `${course.bendCount} bends`
    hint.textContent = `${format}  ·  ${current.seconds} s`
  }

  function move(position: Vector2) {
    const current = layouts[key]
    const points = current.points.map((p, i) => i === selected ? { ...p, ...position } : p)
    const next = { ...current, points }
    if (!validLayout(next) || overlaps(road(next))) {
      hint.textContent = 'Leave more space between sections'
      return
    }
    layouts[key] = next
    show()
  }

  canvas.onpointerdown = event => {
    if (selected !== -1) return
    const pos = pointAt(canvas, event)
    let nearest = GRAB_RADIUS
    for (const [i, point] of layouts[key].points.entries()) {
      const gap = distance(pos, point)
      if (gap >= nearest) continue
      nearest = gap
      selected = i
    }
    if (selected !== -1) canvas.setPointerCapture(event.pointerId)
  }
  canvas.onpointermove = event => {
    if (selected !== -1 && canvas.hasPointerCapture(event.pointerId)) move(pointAt(canvas, event))
  }
  canvas.onlostpointercapture = () => { selected = -1; show() }
  show()
  return {
    layout: () => layouts[key],
    select(course: keyof typeof layouts) { key = course; show() },
    reset() { layouts[key] = key === 'sprint' ? sprint : circuit; show() },
  }
}

function drawPins(ctx: CanvasRenderingContext2D, layout: Layout, scale: number) {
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
