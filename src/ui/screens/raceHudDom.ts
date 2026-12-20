import { button } from '@/ui/dom'

/** A second finger on the HUD may never produce a click while steering. */
export function raceActionButton(label: string, action: string, activate: () => void, className: string): HTMLButtonElement {
  const target = button(label, action, activate, className)
  let handledOnPress = false
  const isDirectPress = (event: PointerEvent) => event.pointerType === 'touch' || event.pointerType === 'pen'
  target.addEventListener('pointerdown', event => {
    handledOnPress = isDirectPress(event)
    if (target.disabled || !handledOnPress) return
    event.preventDefault()
    event.stopPropagation()
    activate()
  })
  // A delayed click can outlast the cooldown. Older WebViews only provide click detail.
  // A fresh mouse press clears the guard. Keyboard and assistive clicks have zero detail.
  target.addEventListener('click', event => {
    if (handledOnPress && (isDirectPress(event) || event.detail > 0)) event.stopImmediatePropagation()
  }, true)
  return target
}

export function setTextIfChanged(node: Node & { textContent: string | null }, value: string): void {
  if (node.textContent !== value) node.textContent = value
}

export function setAttributeIfChanged(node: Element, name: string, value: string): void {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value)
}

export function setHiddenIfChanged(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden
}

export function setDisabledIfChanged(node: HTMLButtonElement, disabled: boolean): void {
  if (node.disabled !== disabled) node.disabled = disabled
}

export function setPressedIfChanged(node: HTMLElement, pressed: boolean): void {
  if (node.classList.contains('pressed') !== pressed) node.classList.toggle('pressed', pressed)
}
