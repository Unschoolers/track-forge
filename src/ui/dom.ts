export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function button(
  label: string,
  action: string,
  onClick: () => void,
  className = 'button',
): HTMLButtonElement {
  const node = element('button', className, label)
  node.type = 'button'
  node.dataset.action = action
  const classes = className.split(/\s+/)
  node.dataset.menuActionIntent = classes.includes('button-danger')
    ? 'danger'
    : classes.includes('button-primary') || classes.includes('tf-menu-action--primary')
      ? 'primary'
      : 'secondary'
  node.addEventListener('click', onClick)
  return node
}

/** Visual surfaces are glass by default. Non-optical content is an explicit,
 * reviewable exception, never an unclassified custom panel. */
export type UiSurfaceMaterial = 'glass' | 'artwork' | 'live' | 'dense'
export function createUiSurface<K extends 'div' | 'section' | 'article' | 'ol' | 'ul' | 'fieldset' | 'nav'>(
  tag: K, className: string, material: UiSurfaceMaterial = 'glass',
): HTMLElementTagNameMap[K] {
  const surface = element(tag, className)
  surface.dataset.uiSurface = material
  return surface
}

export function statusText(className: string, text?: string): HTMLParagraphElement {
  const paragraph = element('p', className, text)
  paragraph.setAttribute('role', 'status')
  return paragraph
}

export function labelGroup<T extends HTMLElement>(group: T, label: string): T {
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  return group
}

export function setChoiceActive(control: HTMLElement, active: boolean): void {
  control.classList.toggle('active', active)
  control.setAttribute('aria-pressed', String(active))
}

export function setupChoice(label: string, action: string, select: () => void, active: boolean): HTMLButtonElement {
  const choice = button(label, action, select, 'setup-choice')
  setChoiceActive(choice, active)
  return choice
}

export function selectWithOptions(
  className: string, entries: readonly (readonly [value: string, label: string])[], label?: string,
): HTMLSelectElement {
  const select = element('select', className)
  if (label) select.setAttribute('aria-label', label)
  for (const [value, title] of entries) select.append(new Option(title, value))
  return select
}
