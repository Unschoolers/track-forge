import { createMenuAction } from '@/ui/menu/menuControls'
import { emitMenuSound, skipMenuClick } from '@/ui/menuSound'
import '@/styles/card-flip.css'

const TAP_SLOP = 10

/** Revealed Cup receipts and season collectibles turn over without replaying the award. */
export function attachCardFlip(stage: HTMLElement, face: HTMLElement, label: string, sound = true): void {
  const card = stage.querySelector<HTMLElement>('.racer-reveal-card')
  const front = stage.querySelector<HTMLElement>('.racer-reveal-front')
  const back = stage.querySelector<HTMLElement>('.racer-reveal-back')
  if (!card || !front || !back) return
  back.dataset.rarity = card.dataset.rarity
  back.classList.remove('reward-card-back')
  back.replaceChildren(face)
  const flip = createMenuAction('↻', 'collection-flip', () => {
    delete card.dataset.inspecting
    const stats = card.toggleAttribute('data-stats')
    back.setAttribute('aria-hidden', String(!stats))
    front.setAttribute('aria-hidden', String(stats))
    flip.setAttribute('aria-label', stats ? 'Show racer artwork' : label)
    if (sound && stage.isConnected) emitMenuSound(flip, 'card-turn')
  })
  skipMenuClick(flip)
  flip.classList.add('tf-menu-icon-action', 'collection-flip')
  flip.setAttribute('aria-label', label)
  stage.append(flip)
  attachCardTap(stage, flip)
}

function attachCardTap(stage: HTMLElement, flip: HTMLButtonElement): void {
  let down: PointerEvent | undefined
  let suppressClick = false
  const onArtwork = (event: MouseEvent) => !stage.hasAttribute('data-editing') &&
    !(event.target instanceof Element && event.target.closest('button'))
  const moved = (event: MouseEvent) => down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > TAP_SLOP

  stage.addEventListener('pointerdown', event => {
    suppressClick = !event.isPrimary || !onArtwork(event)
    down = suppressClick ? undefined : event
  })
  stage.addEventListener('pointermove', event => {
    if (event.pointerId === down?.pointerId && moved(event)) suppressClick = true
  })
  stage.addEventListener('pointercancel', () => { down = undefined; suppressClick = true })
  stage.addEventListener('pointerup', event => {
    if (!down || down.pointerId !== event.pointerId || event.pointerType !== 'touch') return
    // Chromium can omit the first compatibility click after a swipe. Handle the
    // tap on release and ignore its optional click until the next press.
    const tapped = !suppressClick && !moved(event) && onArtwork(event)
    down = undefined
    suppressClick = true
    if (tapped) flip.click()
  })
  stage.addEventListener('click', event => {
    if (!suppressClick && !moved(event) && onArtwork(event)) flip.click()
  })
}
