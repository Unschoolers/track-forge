const editorDock = '.scenery-brush, .scenery-control, .scenery-copy, .texture-brush, .zone-brush'

/** Keep the tab stop when editor chrome is rebuilt after a brush or scenery edit. */
export function captureEditorDockFocus(root: HTMLElement): string | undefined {
  const control = root.ownerDocument.activeElement
  if (!(control instanceof HTMLElement) || !root.contains(control) ||
      !control.matches(':focus-visible') || !control.closest(editorDock)) return undefined
  return control.dataset.action
}

export function restoreEditorDockFocus(screen: HTMLElement, action: string | undefined): void {
  if (!action) return
  const dock = screen.querySelector(editorDock)
  if (!dock) return
  const controls = [...dock.querySelectorAll<HTMLElement>('[data-action]:not(:disabled, [hidden])')]
  const replacement = controls.find(control => control.dataset.action === action)
  const exit = action === 'close-scenery-control' || action === 'scenery-copy-done'
  const target = replacement ?? (exit
    ? dock.querySelector<HTMLElement>('[data-scenery-kind][aria-pressed="true"]')
    : dock.querySelector<HTMLElement>('[data-action="scenery-copy-done"]'))
  target?.focus({ preventScroll: true })
}
