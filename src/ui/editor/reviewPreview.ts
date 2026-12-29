import type { Vector2 } from '@/domain/geometry/vector2'
import { paintReviewMap, type ReviewMapSource } from '@/presentation/environments/editorReviewMap'
import { reviewEditorZones, type ZoneReview } from '@/presentation/environments/editorZoneReview'
import { loadSceneryBitmapArt } from '@/presentation/environments/sceneryBitmapArt'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { element, createUiSurface } from '@/ui/dom'

const PREVIEW = { width: 960, height: 480, sliceMs: 4 }

/** One cancellable job per open review. Navigation only repaints the completed plan. */
function reviewFrames() {
  let frame = 0
  let closed = false
  function run<T>(steps: Generator<void, T, void>, done: (value: T) => void) {
    if (closed) return
    cancelAnimationFrame(frame)
    const tick = () => {
      const deadline = performance.now() + PREVIEW.sliceMs
      do {
        const next = steps.next()
        if (next.done) {
          done(next.value)
          return
        }
      } while (performance.now() < deadline)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }
  return { run, get closed() { return closed }, dispose: () => { closed = true; cancelAnimationFrame(frame) } }
}

export function reviewPreview(source: ReviewMapSource, receive: (reviews: readonly ZoneReview[], count: number) => void) {
  const frames = reviewFrames()
  const surface = createUiSurface('div', 'review-preview', 'artwork')
  const status = element('p', 'review-loading', 'Checking scenery…')
  status.setAttribute('role', 'status')
  surface.append(status)
  const paint = (items: readonly ZoneItem[], focus?: Vector2) => {
    const canvas = element('canvas')
    canvas.width = PREVIEW.width
    canvas.height = PREVIEW.height
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', focus ? 'Detail of the highlighted site' : 'Scenery placement on the draft')
    surface.dataset.ready = 'false'
    frames.run(paintReviewMap(canvas, source, items, focus), () => {
      surface.replaceChildren(canvas)
      surface.dataset.ready = 'true'
    })
  }
  let items: readonly ZoneItem[] = []
  let artReady = false
  frames.run(reviewEditorZones(source.editor, source.geometry), result => {
    items = result.items
    receive(result.reviews, items.length)
    const artwork = items.length ? loadSceneryBitmapArt() : Promise.resolve()
    void artwork.then(() => {
      if (frames.closed) return
      artReady = true
      paint(items, focus)
    }, () => {
      if (frames.closed) return
      status.textContent = 'Preview artwork unavailable. You can still inspect the placement counts.'
      surface.dataset.ready = 'unavailable'
    })
  })
  let focus: Vector2 | undefined
  return {
    surface, dispose: frames.dispose,
    view(position?: Vector2) {
      focus = position
      if (artReady) paint(items, focus)
    },
  }
}
