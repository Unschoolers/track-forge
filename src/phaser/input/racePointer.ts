import type { RaceControlsPort } from '@/application/ports/input'
import type { SteeringSensitivity } from '@/application/ports/storage'

/** Full-lock drag distance at Normal sensitivity, measured in CSS pixels. */
export const STEERING_RANGE_PX = 88
const STEERING_DEAD_ZONE = 0.08
const STEERING_EXPONENT = 1.6

/** More travel near center gives thumbs precise small corrections without losing full lock. */
export function steeringFromDrag(deltaPx: number): number {
  if (!Number.isFinite(deltaPx)) return 0
  const magnitude = Math.min(1, Math.abs(deltaPx) / STEERING_RANGE_PX)
  if (magnitude <= STEERING_DEAD_ZONE) return 0
  const normalized = (magnitude - STEERING_DEAD_ZONE) / (1 - STEERING_DEAD_ZONE)
  return Math.sign(deltaPx) * normalized ** STEERING_EXPONENT
}

interface SteeringDrag {
  anchor: number
  readonly sensitivity: SteeringSensitivity
  steering: number
}

function sampleDrag(drag: SteeringDrag, x: number): number {
  const delta = x - drag.anchor
  const range = STEERING_RANGE_PX / drag.sensitivity
  if (Math.abs(delta) >= range) {
    // Move the origin only on overtravel. Reversals respond immediately.
    const direction = Math.sign(delta)
    drag.anchor = x - direction * range
    return direction
  }
  return steeringFromDrag(delta * drag.sensitivity)
}

function moveDrag(drag: SteeringDrag, event: PointerEvent): number {
  // Keep the first reversal even when the browser batches it with an overshoot.
  const samples = event.getCoalescedEvents?.()
  for (const sample of samples?.length ? samples : [event]) {
    if (Number.isFinite(sample.clientX)) drag.steering = sampleDrag(drag, sample.clientX)
  }
  return drag.steering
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
  const pointers = new Map<number, SteeringDrag | null>()

  const end = (id: number): void => {
    if (!pointers.delete(id)) return
    controls.endPointer(id)
    try {
      if (target.hasPointerCapture?.(id)) target.releasePointerCapture(id)
    } catch {
      // The browser may already have discarded this pointer.
    }
    onChange()
  }
  const cancel = (): void => {
    for (const id of pointers.keys()) end(id)
  }
  const unsubscribeReset = controls.onReset(cancel)
  const onDown = (event: PointerEvent): void => {
    if (pointers.has(event.pointerId) || !canStart() || (target instanceof HTMLButtonElement && target.disabled)) return
    // HUD buttons are separate DOM targets. Accept the whole exposed canvas:
    // a thumb can regrab on either side while another finger holds Brake.
    event.preventDefault()
    pointers.set(event.pointerId, null)
    // Capture can fail when a pointer has already gone away. Window listeners
    // still receive a release when capture is unavailable.
    try {
      target.setPointerCapture?.(event.pointerId)
    } catch {
      // Keep tracking through the window until release or focus loss.
    }
    if (role === 'steering') {
      controls.beginSteering(event.pointerId, 0)
      pointers.set(event.pointerId, {
        anchor: event.clientX, sensitivity: getSensitivity() ?? 1, steering: 0,
      })
    }
    else if (role === 'left' || role === 'right') controls.beginSteeringButton(event.pointerId, role === 'left' ? -1 : 1)
    else if (role === 'brake') controls.beginBrake(event.pointerId)
    else if (role === 'boost') controls.beginBoost(event.pointerId)
    else controls.beginThrottle(event.pointerId)
    onChange()
  }
  const onMove = (event: PointerEvent): void => {
    const drag = pointers.get(event.pointerId)
    if (!drag) return
    event.preventDefault()
    controls.updateSteering(event.pointerId, moveDrag(drag, event))
    onChange()
  }
  const onUp = (event: PointerEvent): void => end(event.pointerId)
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
