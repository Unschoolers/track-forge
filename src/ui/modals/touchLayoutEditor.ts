import type { Preferences } from '@/application/ports/storage'
import { MAX_TOUCH_SIZE, MIN_TOUCH_SIZE, type TouchControl, type TouchLayout, type TouchLayouts } from '@/application/touchLayouts'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { bindPlacementGestures } from '@/ui/components/placementGestures'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRaceHudControls } from '@/ui/screens/raceHudControls'
import { movePlacement } from '@/ui/screens/touchControlGeometry'
import { activeTouchControls, layoutTouchControls, paintPlacement, touchLayoutKey, type PlacedControl } from '@/ui/screens/touchControlLayout'
import type { ModalFrame } from './modalFrame'

const LABELS: Record<TouchControl, string> = {
  steering: 'Wheel', left: 'Turn left', right: 'Turn right', throttle: 'Gas', brake: 'Brake', recover: 'Recover',
}
const NUDGE = 4

function createToolbar(cancel: () => void, reset: () => void, save: () => void) {
  const header = element('header', 'touch-layout-tools')
  const back = button('←', 'cancel-touch-layout', cancel, 'modal-close')
  back.setAttribute('aria-label', 'Cancel and return to Controls')
  const title = element('h2', 'modal-title', 'HUD layout')
  const group = createUiSurface('div', 'setup-section touch-layout-size')
  const name = element('strong')
  const slider = element('input', 'volume-slider')
  slider.type = 'range'
  slider.min = String(MIN_TOUCH_SIZE)
  slider.max = String(MAX_TOUCH_SIZE)
  slider.dataset.action = 'touch-control-size'
  const percentage = element('output')
  group.append(name, slider, percentage)
  const done = button('Save', 'save-touch-layout', save, 'button button-primary')
  header.append(back, title, group, button('Reset', 'reset-touch-layout', reset), done,
    element('p', 'touch-layout-hint', 'Drag to move. Pinch or use the slider to resize.'))
  function select(control: PlacedControl): void {
    name.textContent = LABELS[control.id]
    slider.setAttribute('aria-label', `${name.textContent} size`)
    slider.value = String(control.value.size)
    percentage.textContent = `${slider.value}%`
    slider.setAttribute('aria-valuetext', percentage.textContent)
  }
  return { header, back, slider, done, select }
}

function createPreview(preferences: Preferences) {
  const view = createRaceHudControls({ ...preferences, controlSize: 'custom' }, () => undefined)
  view.element.classList.add('touch-layout-preview')
  view.boostControl.hidden = true
  view.throttle.hidden = preferences.pedalMode !== 'manual'
  view.pedals.classList.toggle('manual', !view.throttle.hidden)
  view.recover.classList.remove('button')
  view.steering.setAttribute('role', 'button')
  for (const attr of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax']) view.steering.removeAttribute(attr)
  const ids = activeTouchControls(preferences)
  view.steering.hidden = !ids.includes('steering')
  view.steering.tabIndex = view.steering.hidden ? -1 : 0
  view.left.hidden = view.right.hidden = !ids.includes('left')
  for (const id of ids) {
    view[id].dataset.action = `position-${id}`
    view[id].setAttribute('aria-label', `Move ${LABELS[id]}`)
  }
  // The glass surface becomes relatively positioned when its lens mounts.
  // Keep the reserved rectangle independent of that styling.
  const minimap = element('div', 'touch-layout-minimap')
  const label = createUiSurface('div', 'touch-layout-minimap-label')
  label.append(createHomeNavigationIcon('tracks'), element('span', undefined, 'Minimap'))
  minimap.append(label)
  view.element.append(minimap)
  return { ...view, minimap }
}

type Toolbar = ReturnType<typeof createToolbar>
type Scene = ReturnType<typeof layoutTouchControls>

function captureLayout(placed: PlacedControl[]): TouchLayout {
  return Object.fromEntries(placed.map(item => [item.id, item.value]))
}

function bindEditor(scene: Scene, toolbar: Toolbar, remember: (layout: TouchLayout) => void) {
  const { area, placed, reserved } = scene
  let selected: PlacedControl | undefined
  const select = (item: PlacedControl) => {
    selected = item
    for (const control of placed) control.node.setAttribute('aria-pressed', String(item === control))
    toolbar.select(item)
  }
  const occupied = (item: PlacedControl) => reserved.concat(placed.filter(other => other !== item).map(other => other.box))
  const preview = (item: PlacedControl, value: PlacedControl['value']) => {
    paintPlacement(area, item, value)
    select(item)
    remember(captureLayout(placed))
  }
  const bind = (item: PlacedControl) => {
    const node = item.node
    const gestures = bindPlacementGestures({
      stage: node, enabled: () => true, read: () => item.value, preview: value => preview(item, value),
      canStart: () => { select(item); return true },
      move: (start, now) => movePlacement(area, item.base, start.placement, {
        dx: now.center.x - start.center.x, dy: now.center.y - start.center.y,
        size: start.placement.size * (start.distance > 0 ? now.distance / start.distance : 1),
      }, occupied(item)) ?? item.value,
    })
    node.onfocus = node.onclick = () => select(item)
    node.onkeydown = event => {
      const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
      const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
      if (!dx && !dy) return
      event.preventDefault()
      event.stopPropagation()
      preview(item, movePlacement(area, item.base, item.value, {
        dx: dx * NUDGE, dy: dy * NUDGE, size: item.value.size,
      }, occupied(item)) ?? item.value)
    }
    return gestures.dispose
  }
  const disposers = placed.map(bind)
  toolbar.slider.oninput = () => {
    if (!selected) return
    const value = movePlacement(area, selected.base, selected.value, {
      dx: 0, dy: 0, size: toolbar.slider.valueAsNumber,
    }, occupied(selected))
    preview(selected, value ?? selected.value)
  }
  toolbar.done.disabled = !placed.length
  if (placed[0]) select(placed[0])
  return () => { for (const dispose of disposers) dispose() }
}

/** Stay inside the existing Options dialog so Back can discard the whole draft. */
export function openTouchLayoutEditor(frame: ModalFrame, preferences: Preferences, save: (value: Preferences) => void): void {
  const card = frame.header.parentElement
  if (!card) return
  const content = [...card.children]
  const scroll = frame.body.scrollTop
  const view = createPreview(preferences)
  let draft: TouchLayouts = { ...preferences.touchLayouts }
  let unbind: (() => void) | undefined
  const close = () => {
    observer.disconnect()
    unbind?.()
    frame.overlay.classList.remove('editing-touch-layout')
    card.replaceChildren(...content)
    card.setAttribute('aria-label', 'Options')
    frame.body.scrollTop = scroll
    card.querySelector<HTMLElement>('[data-action="controlSize-custom"]')?.focus({ preventScroll: true })
  }
  const toolbar = createToolbar(close, () => refresh(true), () => {
    close()
    save({ ...preferences, controlSize: 'custom', touchLayouts: draft })
  })
  const refresh = (reset: boolean) => {
    unbind?.()
    const key = touchLayoutKey(preferences)
    const remember = (layout: TouchLayout) => { draft = { ...draft, [key]: layout } }
    const scene = layoutTouchControls(view, preferences, reset ? {} : draft[key] ?? {}, view.minimap)
    if (reset || !draft[key]) remember(captureLayout(scene.placed))
    unbind = bindEditor(scene, toolbar, remember)
  }
  const observer = new ResizeObserver(() => {
    if (view.element.isConnected) refresh(false)
    else observer.disconnect()
  })
  frame.overlay.classList.add('editing-touch-layout')
  card.setAttribute('aria-label', 'HUD layout')
  card.replaceChildren(toolbar.header, view.element)
  toolbar.done.disabled = true
  observer.observe(view.element)
  observer.observe(view.minimap)
  toolbar.back.focus({ preventScroll: true })
}
