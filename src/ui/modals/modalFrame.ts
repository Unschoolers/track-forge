import { button, element } from '@/ui/dom'

export interface ModalFrame {
  readonly overlay: HTMLElement
  readonly header: HTMLElement
  readonly body: HTMLElement
  readonly footer: HTMLElement
}

export function createModalFrame(
  title: string,
  subtitle: string,
  close: (() => void) | undefined,
  className = '',
  navigation: 'back' | 'dismiss' | 'screen' = 'back',
): ModalFrame {
  const overlay = element(
    'div',
    `modal-overlay${className ? ` ${className}` : ''}`,
  )
  // The dialog card is a static optical source, even above a live race/editor.
  overlay.dataset.uiMaterial = 'glass'
  const dialog = element('section', 'modal-card')
  dialog.setAttribute('role', navigation === 'screen' ? 'region' : 'dialog')
  if (navigation === 'screen') dialog.dataset.navigationScreen = 'true'
  else dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', title)
  const header = element('header', 'modal-header')
  const heading = element('div')
  heading.append(
    element('h2', 'modal-title', title),
    element('p', 'modal-subtitle', subtitle),
  )
  header.append(heading)
  if (close) {
    const dismiss = navigation === 'dismiss'
    const closeButton = button(dismiss ? '×' : '←', 'close-dialog', close, 'modal-close')
    closeButton.setAttribute('aria-label', dismiss ? 'Close' : 'Back')
    if (dismiss) header.append(closeButton)
    else { closeButton.classList.add('modal-back'); header.prepend(closeButton) }
  }
  const body = element('div', 'modal-body')
  const footer = element('footer', 'modal-footer')
  dialog.append(header, body, footer)
  overlay.append(dialog)
  return { overlay, header, body, footer }
}

export function setModalTitle(frame: ModalFrame, title: string): void {
  const heading = frame.header.querySelector('h2')
  if (heading) heading.textContent = title
  frame.overlay.querySelector('.modal-card')?.setAttribute('aria-label', title)
  frame.body.scrollTop = 0
}
