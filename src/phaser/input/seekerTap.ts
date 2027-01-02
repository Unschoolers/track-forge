import type { Vector2 } from '@/domain/model'

const MAX_TAP_MS = 350
const TAP_SLOP_PX = 8
export interface SeekerHit { readonly target: number; readonly point: Vector2 }

interface Touch {
  readonly start: PointerEvent
  readonly hit: SeekerHit
}

function moved(start: PointerEvent, end: PointerEvent) {
  return Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) > TAP_SLOP_PX
}

/** Pick the frame the driver saw on press. Let steering run normally until release proves a tap. */
export function bindSeekerTap(
  canvas: HTMLCanvasElement, pick: (event: PointerEvent) => SeekerHit | undefined, submit: (hit: SeekerHit) => void,
) {
  const controller = new AbortController()
  const { signal } = controller
  let touch: Touch | undefined
  function cancel() { touch = undefined }
  function reject(event: PointerEvent) {
    if (touch?.start.pointerId === event.pointerId) cancel()
  }
  function start(event: PointerEvent) {
    if (event.button !== 0 || touch) return
    const hit = pick(event)
    if (hit) touch = { start: event, hit }
  }
  function move(event: PointerEvent) {
    if (!touch || touch.start.pointerId !== event.pointerId) return
    const down = touch.start
    if (moved(down, event) || event.getCoalescedEvents?.().some(sample => moved(down, sample))) cancel()
  }
  function release(event: PointerEvent) {
    if (!touch || touch.start.pointerId !== event.pointerId) return
    const { start, hit } = touch
    cancel()
    if (event.timeStamp - start.timeStamp <= MAX_TAP_MS && !moved(start, event)) submit(hit)
  }
  canvas.addEventListener('pointerdown', start, { signal })
  canvas.addEventListener('lostpointercapture', reject, { signal })
  window.addEventListener('pointermove', move, { signal })
  window.addEventListener('pointerup', release, { signal })
  window.addEventListener('pointercancel', reject, { signal })
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener('resize', cancel, { signal })
  document.addEventListener('visibilitychange', cancel, { signal })
  return () => {
    controller.abort()
    cancel()
  }
}
