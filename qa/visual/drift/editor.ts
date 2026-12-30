import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { HALF, LOT, circuit, distance, overlaps, road, sprint, type Layout } from './layouts'
import { context, lot } from './lot'

const { width: WIDTH, height: HEIGHT, margin } = LOT
const HANDLE = { radius: 26, grabRadius: 86, spacing: 95 }

function pointAt(canvas: HTMLCanvasElement, event: PointerEvent) {
  const area = canvas.getBoundingClientRect()
  return { x: Math.max(margin, Math.min(WIDTH - margin, (event.clientX - area.left) * WIDTH / area.width)),
    y: Math.max(margin, Math.min(HEIGHT - margin, (event.clientY - area.top) * HEIGHT / area.height)) }
}

function handles(ctx: CanvasRenderingContext2D, layout: Layout) {
  ctx.lineWidth = 8
  for (const [index, point] of layout.points.entries()) {
    ctx.beginPath()
    ctx.arc(point.x, point.y, HANDLE.radius, 0, TAU)
    ctx.fillStyle = index === 0 ? '#ff7439' : '#122236'
    ctx.strokeStyle = '#fff'
    ctx.fill()
    ctx.stroke()
  }
}

function validLayout(layout: Layout) {
  const first = layout.points[0]
  return first && layout.points.every((point, i) => {
    const next = layout.points[i + 1] ?? (layout.laps > 1 ? first : undefined)
    return !next || distance(point, next) > HANDLE.spacing
  })
}

function preview(ctx: CanvasRenderingContext2D, surface: CanvasPattern, layout: Layout) {
  const path = road(layout)
  const course = createDriftCourse(path, layout.laps)
  lot(path, course, surface)(ctx, { x: WIDTH * HALF, y: HEIGHT * HALF }, WIDTH * HALF)
  handles(ctx, layout)
  return course
}

export function editor(canvas: HTMLCanvasElement, surface: CanvasPattern, hint: HTMLElement) {
  const ctx = context(canvas)
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const layouts = { sprint, circuit }
  let key: keyof typeof layouts = 'sprint'
  let selected = -1

  function show() {
    const current = layouts[key]
    const course = preview(ctx, surface, current)
    hint.textContent = `${course.bendCount} bends  ·  ${current.seconds} s  ·  Drag a dot to edit`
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
    let nearest = HANDLE.grabRadius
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
