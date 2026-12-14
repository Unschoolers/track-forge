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
