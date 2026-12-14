import { DEFAULT_AVATAR_PLACEMENT, normalizeAvatarPlacement, type AvatarPlacement } from '@/application/avatarPlacement'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { applyAvatarPlacement } from '@/ui/components/avatarSticker'

type Point = { x: number; y: number }
type Gesture = { center: Point; distance: number; placement: AvatarPlacement }

function gestureGeometry(points: ReadonlyMap<number, Point>, placement: AvatarPlacement): Gesture {
  const [first, second] = Array.from(points.values())
  if (!first) return { center: { x: 0, y: 0 }, distance: 0, placement }
  return second ? {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(first.x - second.x, first.y - second.y),
    placement,
  } : { center: first, distance: 0, placement }
}

/** No global listeners, timers or rendering loop. Keep gesture changes local until Done. */
function attachGestures(
  stage: HTMLElement, image: HTMLImageElement, read: () => AvatarPlacement,
  preview: (value: AvatarPlacement) => void, enabled: () => boolean,
): () => void {
  const points = new Map<number, Point>()
  let baseline: Gesture | undefined
  let original: AvatarPlacement | undefined
  stage.addEventListener('pointerdown', event => {
    if (!enabled() || event.button !== 0 || image.hidden || points.size >= 2) return
    if (event.target instanceof Element && event.target.closest('button')) return
    if (points.size === 0) {
      if (event.target !== image) return
      original = read()
    }
    event.preventDefault()
    points.set(event.pointerId, { x: event.clientX, y: event.clientY })
    stage.setPointerCapture(event.pointerId)
    baseline = gestureGeometry(points, read())
  })
  stage.addEventListener('pointermove', event => {
    if (!points.has(event.pointerId) || !baseline) return
    points.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const now = gestureGeometry(points, read())
    const rect = stage.getBoundingClientRect()
    const scale = baseline.distance > 0 && now.distance > 0
      ? baseline.placement.scale * now.distance / baseline.distance
      : baseline.placement.scale
    const next = normalizeAvatarPlacement({ ...baseline.placement, scale })
    const dx = now.center.x - baseline.center.x
    const dy = now.center.y - baseline.center.y
    // Compensate for the changed travel distance when pinching.
    const widthPerScale = image.offsetWidth / read().scale
    const heightPerScale = image.offsetHeight / read().scale
    const oldWidth = widthPerScale * baseline.placement.scale
    const oldHeight = heightPerScale * baseline.placement.scale
    const newWidth = widthPerScale * next.scale
    const newHeight = heightPerScale * next.scale
    preview(normalizeAvatarPlacement({
      ...next,
      x: (baseline.placement.x * (rect.width - oldWidth) + dx + (oldWidth - newWidth) / 2) / Math.max(1, rect.width - newWidth),
      y: (baseline.placement.y * (rect.height - oldHeight) + dy + (oldHeight - newHeight) / 2) / Math.max(1, rect.height - newHeight),
    }))
  })
  stage.addEventListener('pointerup', event => {
    if (!points.delete(event.pointerId)) return
    if (points.size) {
      baseline = gestureGeometry(points, read())
      return
    }
    baseline = undefined
    original = undefined
  })
  const cancel = (event: PointerEvent) => {
    if (!points.has(event.pointerId)) return
    points.clear()
    baseline = undefined
    if (original) preview(original)
    original = undefined
  }
  stage.addEventListener('pointercancel', cancel)
  stage.addEventListener('lostpointercapture', cancel)
  return () => {
    const ids = [...points.keys()]
    points.clear()
    baseline = undefined
    original = undefined
    for (const id of ids) if (stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id)
  }
}


/** Attach to the real artwork and its actual positioning container, never a replica. */
export function attachAvatarPlacement(
  screen: HTMLElement, stage: HTMLElement, image: HTMLImageElement,
  { value, save, chrome }: { value: AvatarPlacement | undefined; save: (placement: AvatarPlacement) => boolean; chrome: readonly HTMLElement[] },
): HTMLButtonElement {
  let saved = normalizeAvatarPlacement(value)
  let draft = saved
  let editing = false
  const { toolbar, hint, status, controls } = createPlacementToolbar()
  const previousInert = new Map<HTMLElement, boolean>()
  const previousStageHidden = stage.getAttribute('aria-hidden')

  function preview(value: AvatarPlacement): void {
    draft = normalizeAvatarPlacement(value)
    applyAvatarPlacement(image, draft)
    const label = draft.hidden ? 'Show' : 'Hide'
    if (toggleLabel.textContent !== label) toggleLabel.textContent = label
    toggle.setAttribute('aria-pressed', String(draft.hidden))
    smaller.disabled = draft.hidden
    larger.disabled = draft.hidden
  }
  function resize(delta: number): void {
    preview({ ...draft, scale: draft.scale + delta })
  }
  const place = createMenuAction('Place racer', 'place-racer', begin)
  place.classList.add('avatar-place-trigger')
  const done = createMenuAction('Done', 'avatar-done', finish, 'primary')
  const cancel = createMenuAction('Cancel', 'avatar-cancel', () => close())
  const toggle = createMenuAction('Hide', 'avatar-visibility', () => preview({ ...draft, hidden: !draft.hidden }))
  const toggleLabel = element('span', '', 'Hide')
  toggle.replaceChildren(toggleLabel)
  const reset = createMenuAction('Reset', 'avatar-reset', () => preview(DEFAULT_AVATAR_PLACEMENT))
  const smaller = createMenuAction('−', 'avatar-smaller', () => resize(-.05))
  smaller.setAttribute('aria-label', 'Make racer smaller')
  const larger = createMenuAction('+', 'avatar-larger', () => resize(.05))
  larger.setAttribute('aria-label', 'Make racer larger')
  controls.append(smaller, larger, toggle, reset, cancel, done)
  toolbar.append(hint, controls, status)
  screen.append(toolbar)

  const clearGestures = attachGestures(stage, image, () => draft, preview, () => editing)
  function begin(): void {
    if (editing) return
    editing = true
    status.textContent = ''
    screen.classList.add('avatar-placement-active')
    stage.classList.add('avatar-placement-stage')
    stage.removeAttribute('aria-hidden')
    disablePlacementChrome(chrome, previousInert)
    toolbar.hidden = false
    image.tabIndex = 0
    image.setAttribute('aria-label', 'Racer position. Arrow keys to move, plus or minus to resize.')
    preview(saved)
    if (draft.hidden) toggle.focus({ preventScroll: true })
    else image.focus({ preventScroll: true })
  }
  function close(): void {
    clearGestures()
    editing = false
    preview(saved)
    screen.classList.remove('avatar-placement-active')
    stage.classList.remove('avatar-placement-stage')
    if (previousStageHidden !== null) stage.setAttribute('aria-hidden', previousStageHidden)
    restorePlacementChrome(previousInert)
    toolbar.hidden = true
    image.removeAttribute('tabindex')
    image.removeAttribute('aria-label')
    place.focus({ preventScroll: true })
  }
  function finish(): void {
    clearGestures()
    if (JSON.stringify(saved) !== JSON.stringify(draft) && !save(draft)) {
      status.textContent = 'Placement could not be saved. Try again.'
      return
    }
    saved = draft
    close()
  }
  bindPlacementKeyboard(screen, image, { enabled: () => editing, close, read: () => draft, preview, resize })
  return place
}

function createPlacementToolbar() {
  const toolbar = element('div', 'avatar-placement-toolbar')
  toolbar.hidden = true
  toolbar.setAttribute('role', 'group')
  toolbar.setAttribute('aria-label', 'Place racer')
  const hint = element('p', 'avatar-placement-hint', 'Drag to move · Pinch or use + / − to resize')
  const status = element('p', 'avatar-placement-hint')
  status.setAttribute('role', 'status')
  const controls = element('div', 'avatar-placement-actions')
  return { toolbar, hint, status, controls }
}

function disablePlacementChrome(chrome: readonly HTMLElement[], previousInert: Map<HTMLElement, boolean>): void {
  for (const node of chrome) {
    previousInert.set(node, node.inert)
    node.inert = true
    node.classList.add('avatar-placement-chrome')
  }
}

function restorePlacementChrome(previousInert: Map<HTMLElement, boolean>): void {
  for (const [node, inert] of previousInert) {
    node.inert = inert
    node.classList.remove('avatar-placement-chrome')
  }
  previousInert.clear()
}

function bindPlacementKeyboard(screen: HTMLElement, image: HTMLImageElement, actions: {
  enabled: () => boolean
  close: () => void
  read: () => AvatarPlacement
  preview: (value: AvatarPlacement) => void
  resize: (delta: number) => void
}): void {
  screen.addEventListener('keydown', event => {
    if (!actions.enabled()) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      actions.close()
    } else if (event.target === image) {
      const moves: Record<string, readonly [number, number]> = {
        ArrowLeft: [-.025, 0], ArrowRight: [.025, 0], ArrowUp: [0, -.025], ArrowDown: [0, .025],
      }
      const move = moves[event.key]
      const draft = actions.read()
      if (move) actions.preview({ ...draft, x: draft.x + move[0], y: draft.y + move[1] })
      else if (event.key === '+' || event.key === '=') actions.resize(.05)
      else if (event.key === '-') actions.resize(-.05)
      else return
      event.preventDefault()
    }
  })
}
