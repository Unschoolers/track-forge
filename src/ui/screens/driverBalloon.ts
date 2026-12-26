interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(value, high))
}

type Direction = 'left' | 'right' | 'up' | 'down'
interface BalloonSpace {
  readonly region: Box
  readonly side: Direction
  readonly faceX: number
  readonly faceY: number
}

/** Use the contained artwork's upper third as a conservative head exclusion zone. */
export function balloonSpaces(area: Box, sticker: Box, ratio: number): readonly BalloonSpace[] {
  const artHeight = Math.min(sticker.height, sticker.width / ratio)
  const artWidth = artHeight * ratio
  const artTop = sticker.top + (sticker.height - artHeight) * HALF
  const faceX = sticker.left + sticker.width * HALF
  const faceY = artTop + artHeight * FACE_Y
  const leftEdge = faceX - artWidth * HEAD_HALF_WIDTH - TAIL_GAP
  const rightEdge = faceX + artWidth * HEAD_HALF_WIDTH + TAIL_GAP
  const topEdge = artTop - TAIL_GAP
  const bottomEdge = artTop + artHeight * HEAD_HEIGHT + TAIL_GAP
  const right = area.left + area.width
  const bottom = area.top + area.height
  const leftSpace = Math.max(0, Math.min(right, leftEdge) - area.left)
  const rightStart = Math.max(area.left, rightEdge)
  const horizontal: BalloonSpace[] = [
    { side: 'right', faceX, faceY, region: { ...area, width: leftSpace } },
    { side: 'left', faceX, faceY, region: { ...area, left: rightStart, width: Math.max(0, right - rightStart) } },
  ]
  horizontal.sort((a, b) => b.region.width - a.region.width)
  const below = Math.max(area.top, bottomEdge)
  return [...horizontal,
    { side: 'down', faceX, faceY, region: { ...area, height: Math.max(0, Math.min(bottom, topEdge) - area.top) } },
    { side: 'up', faceX, faceY, region: { ...area, top: below, height: Math.max(0, bottom - below) } },
  ]
}

export function balloonPosition(space: BalloonSpace, bubble: Pick<Box, 'width' | 'height'>) {
  const { region, side, faceX, faceY } = space
  const right = region.left + region.width - bubble.width
  const bottom = region.top + region.height - bubble.height
  const left = side === 'right' ? right : side === 'left' ? region.left
    : clamp(faceX - bubble.width * HALF, region.left, right)
  const top = side === 'down' ? bottom : side === 'up' ? region.top
    : clamp(faceY - bubble.height * HALF, region.top, bottom)
  const horizontal = side === 'left' || side === 'right'
  const target = horizontal ? (faceY - top) / bubble.height : (faceX - left) / bubble.width
  return { left, top, tip: clamp(target, TIP_RANGE.min, TIP_RANGE.max), side }
}

const GUTTER = 14
const HEADER_GAP = 12
const FOOTER_GAP = 10
const BUTTON_GAP = 18
const TAIL_GAP = 25
const HALF = .5
const FACE_Y = .15
const HEAD_HALF_WIDTH = .25
const HEAD_HEIGHT = .32
const TIP_RANGE = { min: .27, max: .65 }
const WIDTH = { max: 288, min: 148, fraction: .54 }
const COMPACT = { height: 175, width: 168 }
const DEFAULT_ASPECT = .65
const PERCENT = 100
const ROTATION_CLEARANCE = 6

function inset(value: string, minimum: number) {
  return Math.max(minimum, parseFloat(value) || 0)
}

function room(screen: HTMLElement, stage: HTMLElement) {
  const bounds = stage.getBoundingClientRect()
  const box = (selector: string) => screen.querySelector(selector)?.getBoundingClientRect()
  const style = getComputedStyle(screen)
  const footer = box('.tf-menu-actions')
  const split = matchMedia('(orientation: landscape) and (max-height: 520px)').matches
  const left = split && footer ? footer.right - bounds.left + BUTTON_GAP : inset(style.paddingLeft, GUTTER)
  const edit = split ? box('.home-artwork-actions') : undefined
  const safeRight = bounds.width - inset(style.paddingRight, GUTTER)
  const right = edit?.width ? Math.min(safeRight, edit.left - bounds.left - FOOTER_GAP) : safeRight
  const above = Math.max(box('.tf-menu-header')?.bottom ?? 0, box('.pass-shortcut')?.bottom ?? 0)
  const top = split ? inset(style.paddingTop, HEADER_GAP) : above - bounds.top + HEADER_GAP
  const bottom = split ? bounds.bottom - inset(style.paddingBottom, GUTTER) : footer?.top ?? bounds.bottom
  return { left, top, width: right - left, height: bottom - bounds.top - top - FOOTER_GAP }
}

function fitBalloon(balloon: HTMLElement, stage: HTMLElement, area: Box, space: BalloonSpace): boolean {
  const { region, side } = space
  if (region.width < WIDTH.min || region.height <= 0) return false
  const vertical = side === 'up' || side === 'down'
  const preferred = vertical ? WIDTH.max : Math.max(WIDTH.min, area.width * WIDTH.fraction)
  const width = Math.min(WIDTH.max, region.width, preferred)
  balloon.style.width = `${width}px`
  stage.classList.toggle('driver-compact', region.height < COMPACT.height || width < COMPACT.width)
  const size = { width: balloon.offsetWidth, height: balloon.offsetHeight }
  if (size.height > region.height - ROTATION_CLEARANCE) return false
  const result = balloonPosition(space, size)
  stage.dataset.side = result.side
  balloon.style.left = `${result.left}px`
  balloon.style.top = `${result.top}px`
  balloon.style.setProperty('--tail-position', `${result.tip * PERCENT}%`)
  return true
}

/** Layout is recalculated on menu resize and image decode, never on game ticks. */
export function trackBalloon(screen: HTMLElement, stage: HTMLElement, image: HTMLImageElement, signal: AbortSignal) {
  const wrap = stage.querySelector<HTMLElement>('.driver-speech')
  if (!wrap || typeof ResizeObserver === 'undefined') return () => undefined
  function place(balloon: HTMLElement) {
    if (!stage.isConnected || image.hidden || stage.dataset.step !== 'greet') return
    const area = room(screen, stage)
    const box = stage.getBoundingClientRect()
    const art = image.getBoundingClientRect()
    const sticker = { left: art.left - box.left, top: art.top - box.top, width: art.width, height: art.height }
    const spaces = balloonSpaces(area, sticker, image.naturalWidth / image.naturalHeight || DEFAULT_ASPECT)
    for (const space of spaces) {
      if (fitBalloon(balloon, stage, area, space)) return
    }
    // Extreme custom placements can leave no full-sized head-safe region.
    // Keep the greeting usable in the content area, without a misleading tail.
    stage.dataset.side = 'none'
    stage.classList.add('driver-compact')
    balloon.style.width = `${Math.min(WIDTH.max, area.width)}px`
    balloon.style.left = `${area.left}px`
    balloon.style.top = `${area.top}px`
  }
  const update = () => place(wrap)
  const observer = new ResizeObserver(update)
  observer.observe(stage)
  observer.observe(image)
  observer.observe(wrap)
  for (const part of screen.querySelectorAll('.tf-menu-actions, .pass-shortcut')) observer.observe(part)
  image.addEventListener('load', update, { signal })
  const stop = () => { observer.disconnect(); image.removeEventListener('load', update) }
  signal.addEventListener('abort', stop, { once: true })
  update()
  return stop
}
