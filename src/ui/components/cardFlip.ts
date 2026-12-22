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
  let down: PointerEvent | undefined
  stage.addEventListener('pointerdown', event => { down = event })
  stage.addEventListener('click', event => {
    if (stage.hasAttribute('data-editing') || (event.target instanceof Element && event.target.closest('button'))) return
    if (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > TAP_SLOP) return
    flip.click()
  })
}
