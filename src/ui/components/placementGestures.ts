import { normalizeCardFraming, type CardFraming } from '@/domain/progression/seasonCardFraming'

type Point = { x: number; y: number }
type Gesture<T> = { center: Point; distance: number; placement: T }

function geometry<T>(points: ReadonlyMap<number, Point>, placement: T): Gesture<T> {
  const [first, second] = points.values()
  if (!first) return { center: { x: 0, y: 0 }, distance: 0, placement }
  if (!second) return { center: first, distance: 0, placement }
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(first.x - second.x, first.y - second.y),
    placement,
  }
}

/** Bind at most two captured pointers, rebasing whenever the pointer count changes. */
export function bindPlacementGestures<T>(options: {
  stage: HTMLElement
  read: () => T
  preview: (value: T) => void
  enabled: () => boolean
  canStart: (event: PointerEvent, first: boolean) => boolean
  move: (baseline: Gesture<T>, now: Gesture<T>) => T
}): { reset: () => void; dispose: () => void } {
  const { stage, read, preview, enabled, canStart, move } = options
  const points = new Map<number, Point>()
  let baseline: Gesture<T> | undefined
  let original: T | undefined

  function reset(): void {
    const ids = [...points.keys()]
    points.clear()
    baseline = undefined
    original = undefined
    for (const id of ids) if (stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id)
  }

  function down(event: PointerEvent): void {
    if (!enabled() || event.button !== 0 || points.size >= 2 || points.has(event.pointerId)) return
    const button = event.target instanceof Element && event.target.closest('button')
    if (button && button !== stage) return
    if (!canStart(event, points.size === 0)) return
    if (!points.size) original = read()
    event.preventDefault()
    points.set(event.pointerId, { x: event.clientX, y: event.clientY })
    stage.setPointerCapture(event.pointerId)
    baseline = geometry(points, read())
  }

  function pointerMove(event: PointerEvent): void {
    if (!points.has(event.pointerId) || !baseline) return
    points.set(event.pointerId, { x: event.clientX, y: event.clientY })
    preview(move(baseline, geometry(points, read())))
  }

  function up(event: PointerEvent): void {
    if (!points.delete(event.pointerId)) return
    if (points.size) baseline = geometry(points, read())
    else {
      baseline = undefined
      original = undefined
    }
  }

  function cancel(event: PointerEvent): void {
    if (!points.has(event.pointerId)) return
    const previous = original
    reset()
    if (previous !== undefined) preview(previous)
  }

  stage.addEventListener('pointerdown', down)
  stage.addEventListener('pointermove', pointerMove)
  stage.addEventListener('pointerup', up)
  stage.addEventListener('pointercancel', cancel)
  stage.addEventListener('lostpointercapture', cancel)
  return {
    reset,
    dispose: () => {
      reset()
      stage.removeEventListener('pointerdown', down)
      stage.removeEventListener('pointermove', pointerMove)
      stage.removeEventListener('pointerup', up)
      stage.removeEventListener('pointercancel', cancel)
      stage.removeEventListener('lostpointercapture', cancel)
    },
  }
}

/** Card offsets are measured from the stage center in fractions of its dimensions. */
export function attachCardGestures(
  stage: HTMLElement, read: () => CardFraming, preview: (value: CardFraming) => void, enabled: () => boolean,
): () => void {
  return bindPlacementGestures({
    stage, read, preview, enabled, canStart: () => true,
    move: (baseline, now) => {
      const rect = stage.getBoundingClientRect()
      const width = Math.max(1, rect.width)
      const height = Math.max(1, rect.height)
      const start = baseline.placement
      const scale = baseline.distance > 0
        ? start.scale * now.distance / baseline.distance : start.scale
      const next = normalizeCardFraming({ ...start, scale })
      const ratio = next.scale / start.scale
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      return normalizeCardFraming({
        ...next,
        x: (now.center.x - centerX + (centerX + start.x * width - baseline.center.x) * ratio) / width,
        y: (now.center.y - centerY + (centerY + start.y * height - baseline.center.y) * ratio) / height,
      })
    },
  }).dispose
}
