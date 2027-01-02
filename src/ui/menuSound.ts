import type { FeedbackPort, UiSound } from '@/application/ports/feedback'

export const MENU_SOUND_EVENT = 'menu-sound'
const charges = new WeakMap<HTMLElement, AbortController>()

/** Skip and removal must still stop the tension sound once the reveal has left the DOM. */
export function cancelRewardSound(element: HTMLElement): void {
  charges.get(element)?.abort()
  charges.delete(element)
}

/** Send a sound from the active UI subtree to the host. */
export function emitMenuSound(element: HTMLElement, sound: UiSound): void {
  element.dispatchEvent(new CustomEvent<UiSound>(MENU_SOUND_EVENT, { bubbles: true, detail: sound }))
}

/** Dedicated controls emit their own sound after the relevant action. */
export function skipMenuClick(button: HTMLButtonElement): void {
  button.dataset.skipMenuClick = 'true'
}

const OPEN_ACTIONS = new Set([
  'garage', 'collection', 'setup-garage', 'setup-appearance', 'pause-garage', 'results-garage', 'nearby-garage', 'nearby-appearance',
  'drift-tune', 'drift-appearance', 'arcade-tune', 'arcade-appearance', 'garage-collection-tab', 'quest-paint-collection',
])
const BACK_ACTIONS = new Set(['garage-collection-back', 'quest-collection-back'])

export function menuClickSound(button: HTMLButtonElement): UiSound | undefined {
  if (button.classList.contains('modal-back') || BACK_ACTIONS.has(button.dataset.action ?? '')) return 'back'
  if (OPEN_ACTIONS.has(button.dataset.action ?? '')) return 'open'
  return undefined
}

function buttonEmphasis(button: HTMLButtonElement): 'normal' | 'confirm' | 'danger' {
  if (button.dataset.menuActionIntent === 'danger' || button.classList.contains('button-danger')) return 'danger'
  if (button.dataset.menuActionIntent === 'primary' || button.classList.contains('button-primary') ||
    button.classList.contains('tf-menu-action--primary')) return 'confirm'
  return 'normal'
}

export function attachMenuSounds(root: HTMLElement, feedback: FeedbackPort): () => void {
  const unlock = () => feedback.unlock()
  const onSound = (event: Event) => {
    const sound = (event as CustomEvent<UiSound>).detail
    if (sound === 'reward-charge' && event.target instanceof HTMLElement) {
      cancelRewardSound(event.target)
      const charge = new AbortController()
      charges.set(event.target, charge)
      feedback.handle({ type: 'ui', emphasis: 'normal', sound, signal: charge.signal })
      return
    }
    feedback.handle({ type: 'ui', emphasis: 'normal', sound })
  }
  const onClick = (event: Event) => {
    const button = (event.target as Element | null)?.closest('button')
    if (!button || button.disabled || button.dataset.skipMenuClick) return
    if (button.matches('.garage-paint-choice, [data-action="garage-clear-avatar"], [data-action^="garage-outfit-"]:not([data-action="garage-outfit-tab"])')) return
    const sound = menuClickSound(button)
    feedback.handle({ type: 'ui', emphasis: buttonEmphasis(button), ...(sound ? { sound } : {}) })
  }
  root.addEventListener('pointerdown', unlock)
  root.addEventListener('click', onClick)
  root.addEventListener(MENU_SOUND_EVENT, onSound)
  return () => {
    root.removeEventListener('pointerdown', unlock)
    root.removeEventListener('click', onClick)
    root.removeEventListener(MENU_SOUND_EVENT, onSound)
  }
}
