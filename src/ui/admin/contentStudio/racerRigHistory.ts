import { button, createUiSurface } from '@/ui/dom'

const HISTORY_LIMIT = 40

/** Keep immutable editor values only. A drag or slider sweep is one change. */
export function createRigHistory<T>(root: HTMLElement, prefix: string, current: () => T | undefined, restore: (value: T) => boolean) {
  const before: T[] = [], after: T[] = []
  let active: number | undefined
  let recorded = false
  const undo = button('Undo', `${prefix}-undo`, () => step(before, after), 'tf-menu-action')
  const redo = button('Redo', `${prefix}-redo`, () => step(after, before), 'tf-menu-action')
  const tools = createUiSurface('div', 'racer-rig-row racer-rig-history')
  tools.append(undo, redo)

  function refresh() {
    undo.disabled = !before.length
    redo.disabled = !after.length
  }
  function finish() { active = undefined; recorded = false }
  function step(source: T[], target: T[]) {
    const previous = source.at(-1), value = current()
    if (previous === undefined || value === undefined) return
    finish()
    if (!restore(previous)) return
    source.pop()
    target.push(value)
    refresh()
  }
  function remember(value: T) {
    if (recorded) return
    before.push(value)
    if (before.length > HISTORY_LIMIT) before.shift()
    after.length = 0
    recorded = active !== undefined
    refresh()
  }
  root.addEventListener('pointerdown', event => {
    if (event.isPrimary === false) return
    finish()
    if (event.target instanceof Element && event.target.closest('.racer-rig-overlay, input[type=range]')) active = event.pointerId
  }, true)
  function end(event: PointerEvent) { if (event.pointerId === active) finish() }
  root.addEventListener('pointerup', end, true)
  root.addEventListener('pointercancel', end, true)
  root.addEventListener('lostpointercapture', end, true)
  root.addEventListener('change', finish)
  refresh()
  return {
    tools, remember,
    clear() { before.length = after.length = 0; finish(); refresh() },
  }
}
