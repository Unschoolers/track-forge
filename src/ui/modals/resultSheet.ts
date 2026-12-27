import { button, createUiSurface, element } from '@/ui/dom'
import type { ModalFrame } from './modalFrame'

/** Keep the same dialog, live standings and focus boundary while drilling down. */
export function addResultSheet(frame: ModalFrame, label: string, content: HTMLElement, action: string,
  closeAction = `close-${action}`): HTMLButtonElement {
  const card = frame.header.parentElement
  if (!card) throw new Error('Missing result card')
  const sheet = createUiSurface('section', 'result-sheet', 'dense')
  sheet.hidden = true
  const title = element('h3', 'result-sheet-title', label)
  const top = element('div', 'result-sheet-top')
  let previous: HTMLElement[] = []
  const open = button(label, action, () => {
    previous = [...card.children].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.hidden)
    for (const node of previous) node.hidden = true
    sheet.hidden = false
    back.focus({ preventScroll: true })
  })
  const back = button('‹', closeAction, () => {
    sheet.hidden = true
    for (const node of previous) node.hidden = false
    open.focus({ preventScroll: true })
  }, 'modal-close result-sheet-back')
  back.setAttribute('aria-label', 'Back')
  top.append(back, title)
  content.classList.add('result-sheet-content')
  sheet.append(top, content)
  card.append(sheet)
  sheet.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    back.click()
  })
  return open
}
