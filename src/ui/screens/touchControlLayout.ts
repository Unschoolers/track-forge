import type { Preferences } from '@/application/ports/storage'
import { MIN_TOUCH_SIZE, type TouchControl, type TouchLayout, type TouchLayoutKey, type TouchPlacement } from '@/application/touchLayouts'
import type { createRaceHudControls } from './raceHudControls'
import { type Box, boxPlacement, nearestFreeBox, placementBox } from './touchControlGeometry'

type Controls = ReturnType<typeof createRaceHudControls>
type Target = { id: TouchControl; node: HTMLElement; base: Box }
export type PlacedControl = Target & { box: Box; value: TouchPlacement }

export function touchLayoutKey(preferences: Preferences): TouchLayoutKey {
  const orientation = window.innerWidth > window.innerHeight ? 'landscape' : 'portrait'
  return `${orientation}-${preferences.steeringLayout ?? 'drag'}-${preferences.pedalMode ?? 'auto'}-${preferences.steeringHand ?? 'left'}`
}

export function activeTouchControls(preferences: Preferences): TouchControl[] {
  const ids: TouchControl[] = preferences.steeringLayout === 'buttons' ? ['left', 'right'] : ['steering']
  ids.push('brake')
  if (preferences.pedalMode === 'manual') ids.push('throttle')
  ids.push('recover')
  return ids
}

function relativeBox(area: DOMRect, node: HTMLElement): Box {
  const rect = node.getBoundingClientRect()
  return { x: rect.left - area.left, y: rect.top - area.top, width: rect.width, height: rect.height }
}

function paintBox(node: HTMLElement, box: Box): void {
  node.style.setProperty('--control-x', `${box.x}px`)
  node.style.setProperty('--control-y', `${box.y}px`)
  node.style.setProperty('--control-width', `${box.width}px`)
  node.style.setProperty('--control-height', `${box.height}px`)
}

export function paintPlacement(area: DOMRect, control: PlacedControl, value: TouchPlacement): void {
  control.value = value
  control.box = placementBox(area, control.base, value)
  paintBox(control.node, control.box)
}

function placeControls(area: DOMRect, targets: Target[], layout: TouchLayout, reserved: Box[]): PlacedControl[] {
  const placed: PlacedControl[] = []
  const occupied = [...reserved]
  for (const target of targets) {
    const { id, base } = target
    const value = layout[id] ?? boxPlacement(area, base)
    const box = nearestFreeBox(area, placementBox(area, base, value), occupied)
    if (!box) return []
    occupied.push(box)
    placed.push({ ...target, value: boxPlacement(area, box, value.size), box })
  }
  return placed
}

/** Read Standard's real, responsive CSS geometry only when the HUD geometry changes.
 * Very small windows can require a smaller arrangement than the saved one. */
export function layoutTouchControls(view: Controls, preferences: Preferences, layout: TouchLayout, minimap: HTMLElement) {
  const bar = view.element
  delete bar.dataset.positioned
  const area = bar.getBoundingClientRect()
  const targets = activeTouchControls(preferences).map(id => ({
    id, node: view[id], base: relativeBox(area, view[id]),
  }))
  const reserved: Box[] = []
  const tools = minimap.parentElement?.querySelector<HTMLElement>('.drive-tools')
  if (tools) reserved.push(relativeBox(area, tools))
  if (!minimap.hidden) reserved.push(relativeBox(area, minimap))
  if (!view.boostControl.hidden) reserved.push(relativeBox(area, view.boostControl))
  let placed = placeControls(area, targets, layout, reserved)
  if (!placed.length) placed = placeControls(area, targets, {}, reserved)
  if (!placed.length) {
    const compact: Partial<Record<TouchControl, TouchPlacement>> = {}
    for (const { id, base } of targets) compact[id] = boxPlacement(area, base, MIN_TOUCH_SIZE)
    placed = placeControls(area, targets, compact, reserved)
  }
  for (const { node, box } of placed) paintBox(node, box)
  if (placed.length) bar.dataset.positioned = ''
  return { area, placed, reserved }
}

export function watchRaceLayout(view: Controls, preferences: Preferences, minimap: HTMLElement): (() => void) | undefined {
  if (preferences.controlSize !== 'custom') return undefined
  const observer = new ResizeObserver(() => {
    const layout = preferences.touchLayouts?.[touchLayoutKey(preferences)]
    if (layout || !minimap.hidden) layoutTouchControls(view, preferences, layout ?? {}, minimap)
    else delete view.element.dataset.positioned
  })
  observer.observe(view.element)
  // The map appears after loading. Extra timing rows can move it without resizing it.
  observer.observe(minimap)
  if (minimap.parentElement) observer.observe(minimap.parentElement)
  return () => observer.disconnect()
}
