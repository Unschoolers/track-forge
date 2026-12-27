import { createRaceIcon } from '@/ui/components/raceIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { skipMenuClick } from '@/ui/menuSound'

export function createGarageReset(rematch: boolean, showReset: () => void, applyReset: () => void) {
  const reset = createMenuAction(rematch ? 'Reset' : 'Reset build', 'garage-reset', () => {
    if (rematch) showReset()
    else applyReset()
  })
  if (rematch) reset.prepend(createRaceIcon('restart', 'garage-reset-icon'))
  reset.setAttribute('aria-label', 'Reset selected car')
  return reset
}

export function createGaragePrompt(body: HTMLElement, callbacks: {
  update: () => void; saveDraft: () => boolean; cancelBack: () => void
}, close: () => void, applyReset: () => void) {
  const confirmation = createUiSurface('section', 'garage-leave-confirmation')
  confirmation.hidden = true
  const keep = createMenuAction('Keep editing', 'garage-keep-editing', callbacks.cancelBack)
  const saveAndLeave = createMenuAction('Save and leave', 'garage-save-leave', () => { if (callbacks.saveDraft()) close() }, 'primary')
  skipMenuClick(saveAndLeave)
  const discard = createMenuAction('Discard changes', 'garage-discard', close)
  const confirmReset = createMenuAction('Reset build', 'garage-confirm-reset', () => {
    confirmation.hidden = true
    applyReset()
  }, 'primary')
  const title = element('h3')
  const message = element('p', 'modal-subtitle')
  confirmation.append(title, message, keep, discard, saveAndLeave, confirmReset)
  body.prepend(confirmation)
  function show(kind: 'reset' | 'leave'): void {
    confirmation.dataset.prompt = kind
    const reset = kind === 'reset'
    title.textContent = reset ? 'Reset tuning?' : 'Unsaved tuning changes'
    message.textContent = reset ? 'Restore factory points for this car? You can review the build before saving.'
      : 'Save your changes or discard them before leaving.'
    discard.hidden = saveAndLeave.hidden = reset
    confirmReset.hidden = !reset
    confirmation.hidden = false
    callbacks.update()
    keep.focus()
  }
  return { confirmation, show }
}
