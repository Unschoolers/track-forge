import type { RaceControlsPort } from '@/application/ports/input'
import type { SteeringSensitivity } from '@/application/ports/storage'
import { clamp } from '@/domain/geometry/math'

/** Full-lock drag distance at Normal sensitivity, measured in CSS pixels. */
export const STEERING_RANGE_PX = 96
const STEERING_DEAD_ZONE = 0.08
/** More travel near center gives thumbs precise small corrections without losing full lock. */
export function steeringFromDrag(deltaPx: number): number {
  if (!Number.isFinite(deltaPx)) return 0
  const magnitude = Math.min(1, Math.abs(deltaPx) / STEERING_RANGE_PX)
  if (magnitude <= STEERING_DEAD_ZONE) return 0
  const normalized = (magnitude - STEERING_DEAD_ZONE) / (1 - STEERING_DEAD_ZONE)
  return Math.sign(deltaPx) * normalized ** 1.35
}

/** Inverse of the response curve: regrabbing a moving wheel must not jump. */
function dragFromSteering(steering: number): number {
  if (!Number.isFinite(steering) || steering === 0) return 0
  const magnitude = STEERING_DEAD_ZONE + (1 - STEERING_DEAD_ZONE) * Math.min(1, Math.abs(steering)) ** (1 / 1.35)
  return Math.sign(steering) * magnitude * STEERING_RANGE_PX
}

export interface RacePointerBinding {
  cancel(): void
  destroy(): void
}

/** Pointer coordinates are viewport CSS pixels, independent of canvas resolution. */
export function bindRacePointer(
  target: HTMLElement,
  role: 'steering' | 'left' | 'right' | 'brake' | 'throttle' | 'boost',
  controls: RaceControlsPort,
  { onChange = () => undefined, getSensitivity = () => 1, canStart = () => true }: {
    onChange?: (() => void) | undefined
    getSensitivity?: (() => SteeringSensitivity | undefined) | undefined
    canStart?: (() => boolean) | undefined
  } = {},
): RacePointerBinding {
  const anchors = new Map<number, number>()

  const end = (id: number, springReturn = false): void => {
    if (!anchors.delete(id)) return
    controls.endPointer(id, springReturn && role === 'steering')
    try {
      if (target.hasPointerCapture?.(id)) target.releasePointerCapture(id)
    } catch {
      // The browser may already have discarded this pointer.
    }
    onChange()
  }
  const cancel = (): void => {
    for (const id of anchors.keys()) end(id)
  }
  const unsubscribeReset = controls.onReset(cancel)
  const onDown = (event: PointerEvent): void => {
    if (anchors.has(event.pointerId) || !canStart() || (target instanceof HTMLButtonElement && target.disabled)) return
    // HUD buttons are separate DOM targets. Accept the whole exposed canvas:
    // a thumb can regrab on either side while another finger holds Brake.
    event.preventDefault()
    anchors.set(event.pointerId, event.clientX)
    // Capture can fail when a pointer has already gone away. Window listeners
    // still receive a release when capture is unavailable.
    try {
      target.setPointerCapture?.(event.pointerId)
    } catch {
      // Keep tracking through the window until release or focus loss.
    }
    if (role === 'steering') {
      const caught = controls.beginSteering(event.pointerId, 0) ?? 0
      if (caught !== 0) anchors.set(event.pointerId, event.clientX - dragFromSteering(caught) / (getSensitivity() ?? 1))
    }
    else if (role === 'left' || role === 'right') controls.beginSteeringButton(event.pointerId, role === 'left' ? -1 : 1)
    else if (role === 'brake') controls.beginBrake(event.pointerId)
    else if (role === 'boost') controls.beginBoost(event.pointerId)
    else controls.beginThrottle(event.pointerId)
    onChange()
  }
  const onMove = (event: PointerEvent): void => {
    const initialAnchor = anchors.get(event.pointerId)
    if (initialAnchor === undefined || role !== 'steering') return
    event.preventDefault()
    const sensitivity = getSensitivity() ?? 1
    const range = STEERING_RANGE_PX / sensitivity
    // Track the whole drag in order. A browser may batch crossing full lock
    // and starting the reversal into one event, so the endpoint alone can
    // leave the steering stuck at full lock for the first counter-steer.
    const samples = event.getCoalescedEvents?.()
    let anchor = initialAnchor
    let travel = 0
    for (const sample of samples?.length ? samples : [event]) {
      const delta = sample.clientX - anchor
      travel = Number.isFinite(delta) ? clamp(delta, -range, range) : 0
      if (Number.isFinite(delta) && delta !== travel) {
        anchor = sample.clientX - travel
      }
    }
    anchors.set(event.pointerId, anchor)
    controls.updateSteering(event.pointerId, steeringFromDrag(travel * sensitivity))
    onChange()
  }
  const onUp = (event: PointerEvent): void => end(event.pointerId, true)
  const onCancel = (event: PointerEvent): void => end(event.pointerId)
  const onOut = (event: PointerEvent): void => {
    if (event.relatedTarget === null && !target.hasPointerCapture?.(event.pointerId)) {
      end(event.pointerId)
    }
  }
  const onVisibility = (): void => {
    if (document.hidden) cancel()
  }

  return listenForRacePointers(target, { onDown, onMove, onUp, onCancel, onOut, onVisibility, cancel, unsubscribeReset })
}

function listenForRacePointers(target: HTMLElement, listeners: {
  onDown: (event: PointerEvent) => void
  onMove: (event: PointerEvent) => void
  onUp: (event: PointerEvent) => void
  onCancel: (event: PointerEvent) => void
  onOut: (event: PointerEvent) => void
  onVisibility: () => void
  cancel: () => void
  unsubscribeReset: () => void
}): RacePointerBinding {
  const { onDown, onMove, onUp, onCancel, onOut, onVisibility, cancel, unsubscribeReset } = listeners
  target.addEventListener('pointerdown', onDown)
  target.addEventListener('lostpointercapture', onCancel)
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('pointerout', onOut)
  window.addEventListener('blur', cancel)
  window.addEventListener('resize', cancel)
  document.addEventListener('visibilitychange', onVisibility)

  return {
    cancel,
    destroy(): void {
      cancel()
      unsubscribeReset()
      target.removeEventListener('pointerdown', onDown)
      target.removeEventListener('lostpointercapture', onCancel)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('pointerout', onOut)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('resize', cancel)
      document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
