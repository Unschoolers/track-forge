interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(value, high))
}

/** Work in sticker coordinates, compensating for object-fit: contain and the transparent stage. */
export function balloonPosition(area: Box, sticker: Box, ratio: number, bubble: Box) {
  const artHeight = Math.min(sticker.height, sticker.width / ratio)
  const x = sticker.left + sticker.width * HALF
  const y = sticker.top + (sticker.height - artHeight) * HALF + artHeight * FACE_Y
  const onLeft = x < area.left + area.width * HALF
  const target = x + (onLeft ? 1 : -1) * (artHeight * FACE_X + TAIL_GAP)
  const left = clamp(onLeft ? target : target - bubble.width, area.left, area.left + area.width - bubble.width)
  const top = clamp(y - bubble.height * HALF, area.top, area.top + area.height - bubble.height)
  const tip = clamp((y - top) / bubble.height, TIP_RANGE.min, TIP_RANGE.max)
  return { left, top, tip, side: onLeft ? 'left' : 'right' }
}

const GUTTER = 14
const HEADER_GAP = 12
const FOOTER_GAP = 10
const BUTTON_GAP = 18
const TAIL_GAP = 24
const HALF = .5
const FACE_Y = .13
const FACE_X = .08
const TIP_RANGE = { min: .27, max: .65 }
const WIDTH = { max: 288, min: 148, fraction: .54 }
const COMPACT = { height: 175, width: 168 }
const DEFAULT_ASPECT = .65
const PERCENT = 100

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
  const right = bounds.width - inset(style.paddingRight, GUTTER)
  const above = Math.max(box('.tf-menu-header')?.bottom ?? 0, box('.pass-shortcut')?.bottom ?? 0)
  const top = split ? inset(style.paddingTop, HEADER_GAP) : above - bounds.top + HEADER_GAP
  const below = split ? box('.home-artwork-actions') : footer
  const bottom = below?.top ?? bounds.bottom
  return { left, top, width: right - left, height: bottom - bounds.top - top - FOOTER_GAP }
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
    const width = Math.min(WIDTH.max, area.width, Math.max(WIDTH.min, area.width * WIDTH.fraction))
    balloon.style.width = `${width}px`
    stage.classList.toggle('driver-compact', area.height < COMPACT.height || width < COMPACT.width)
    const size = { width: balloon.offsetWidth, height: balloon.offsetHeight, left: 0, top: 0 }
    const result = balloonPosition(area, sticker, image.naturalWidth / image.naturalHeight || DEFAULT_ASPECT, size)
    stage.dataset.side = result.side
    balloon.style.left = `${result.left}px`
    balloon.style.top = `${result.top}px`
    balloon.style.setProperty('--tail-y', `${result.tip * PERCENT}%`)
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
