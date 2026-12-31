import { showDriftWorkspace } from '@/ui/editor/driftWorkspace'
import type { ModalFrame } from '@/ui/modals/modalFrame'
import { drawPins } from '@/ui/editor/driftBoard'
import type { Vector2 } from '@/domain/model'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { HALF, LOT, circuit, distance, overlaps, validLayout, road, sprint, type Layout } from '@/domain/race/driftLayouts'
import { context, lot } from '@/presentation/driftLot'

const { width: WIDTH, height: HEIGHT, margin } = LOT
const GRAB_RADIUS = 86

function pointAt(canvas: HTMLCanvasElement, event: PointerEvent) {
  const area = canvas.getBoundingClientRect()
  return { x: Math.max(margin, Math.min(WIDTH - margin, (event.clientX - area.left) * WIDTH / area.width)),
    y: Math.max(margin, Math.min(HEIGHT - margin, (event.clientY - area.top) * HEIGHT / area.height)) }
}

export function renderDriftLot(ctx: CanvasRenderingContext2D, surface: CanvasPattern, layout: Layout) {
  const path = road(layout)
  const course = createDriftCourse(path, layout.laps)
  lot(path, course, surface)(ctx, { x: WIDTH * HALF, y: HEIGHT * HALF }, WIDTH * HALF)
  return course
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
    draw(frame: ModalFrame, finish: () => void) {
      showDriftWorkspace(frame, surface, layouts[key], next => {
        layouts[key] = next
        show()
        finish()
      })
    },
    setRules(seconds: number, laps: number) {
      layouts[key] = { ...layouts[key], seconds, laps }
      show()
    },
    select(course: keyof typeof layouts) { key = course; show() },
    reset() { layouts[key] = key === 'sprint' ? sprint : circuit; show() },
  }
}

export { parking, context } from '@/presentation/driftLot'
