import type { EditorInputController, PointerSample } from './editorInput'

interface EditorCanvasPointerOptions {
  readonly input: EditorInputController
  readonly sample: (event: PointerEvent) => PointerSample
  readonly canStart: boolean
  readonly canHover: boolean
}

const CANVAS_POINTER_EVENTS = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'lostpointercapture',
  'pointerleave',
] as const

export function listenToEditorCanvas(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  listener: (event: PointerEvent) => void,
): void {
  // Capture delivers drag events even when a finger covers a control.
  for (const type of CANVAS_POINTER_EVENTS) canvas.addEventListener(type, listener, { signal })
}

function overCanvas(canvas: HTMLCanvasElement, event: PointerEvent): boolean {
  return document.elementFromPoint(event.clientX, event.clientY) === canvas
}

function movePointer(canvas: HTMLCanvasElement, event: PointerEvent, options: EditorCanvasPointerOptions): boolean {
  const { input, sample, canHover } = options
  if (!canvas.hasPointerCapture(event.pointerId)) {
    return canHover && event.pointerType !== 'touch' && input.texture.hover(sample(event))
  }
  if (input.navigationActive() || overCanvas(canvas, event)) input.pointerMove(sample(event))
  else if (input.drawingRoad(event.pointerId)) return false
  else input.cancelActiveGesture()
  return true
}

function releasePointer(canvas: HTMLCanvasElement, event: PointerEvent, options: EditorCanvasPointerOptions): void {
  const { input, sample, canHover } = options
  if (input.drawingRoad(event.pointerId) && !overCanvas(canvas, event)) {
    input.finishRoadAtLastSample(event.pointerId)
    return
  }
  const pointer = sample(event)
  input.pointerUp(pointer)
  if (canHover && event.pointerType !== 'touch' && overCanvas(canvas, event)) input.texture.hover(pointer)
}

export function routeEditorCanvasPointer(
  canvas: HTMLCanvasElement,
  event: PointerEvent,
  options: EditorCanvasPointerOptions,
): boolean {
  const { input, sample, canStart } = options
  switch (event.type) {
    case 'pointerdown':
      if (event.button !== 0 || !canStart) return false
      canvas.setPointerCapture(event.pointerId)
      input.pointerDown(sample(event))
      return true
    case 'pointermove':
      return movePointer(canvas, event, options)
    case 'pointerup':
      releasePointer(canvas, event, options)
      return true
    case 'pointercancel':
    case 'lostpointercapture':
      input.pointerCancel(event.pointerId)
      return true
    case 'pointerleave':
      return !canvas.hasPointerCapture(event.pointerId) && input.texture.clearCursor()
    default:
      return false
  }
}
