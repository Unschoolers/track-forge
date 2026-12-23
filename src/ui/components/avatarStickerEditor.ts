import type { SeasonBackgroundAward } from '@/domain/progression/seasonBackground'
import { createHomeBackgroundPicker, type HomeBackgroundOptions } from '@/ui/components/homeBackgroundPicker'
import { DEFAULT_AVATAR_PLACEMENT, normalizeAvatarPlacement, type AvatarPlacement } from '@/application/avatarPlacement'
import { applyAvatarPlacement } from '@/ui/components/avatarSticker'
import { bindPlacementGestures } from '@/ui/components/placementGestures'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

/** Preserve Home's available-travel coordinates and artwork sizing. */
function attachAvatarGestures(
  stage: HTMLElement, image: HTMLImageElement, read: () => AvatarPlacement,
  preview: (value: AvatarPlacement) => void, enabled: () => boolean,
): () => void {
  const gestures = bindPlacementGestures({
    stage, read, preview, enabled,
    canStart: (event, first) => !image.hidden && (!first || event.target === image),
    move: (baseline, now) => {
      const rect = stage.getBoundingClientRect()
      const scale = baseline.distance > 0 && now.distance > 0
        ? baseline.placement.scale * now.distance / baseline.distance
        : baseline.placement.scale
      const next = normalizeAvatarPlacement({ ...baseline.placement, scale })
      const dx = now.center.x - baseline.center.x
      const dy = now.center.y - baseline.center.y
      const widthPerScale = image.offsetWidth / read().scale
      const heightPerScale = image.offsetHeight / read().scale
      const oldWidth = widthPerScale * baseline.placement.scale
      const oldHeight = heightPerScale * baseline.placement.scale
      const newWidth = widthPerScale * next.scale
      const newHeight = heightPerScale * next.scale
      return normalizeAvatarPlacement({
        ...next,
        x: (baseline.placement.x * (rect.width - oldWidth) + dx + (oldWidth - newWidth) / 2) / Math.max(1, rect.width - newWidth),
        y: (baseline.placement.y * (rect.height - oldHeight) + dy + (oldHeight - newHeight) / 2) / Math.max(1, rect.height - newHeight),
      })
    },
  })
  return gestures.reset
}

/** Attach to the real artwork and its actual positioning container, never a replica. */
export function attachAvatarPlacement(
  screen: HTMLElement, stage: HTMLElement, image: HTMLImageElement,
  { value, save, chrome, background }: {
    value: AvatarPlacement | undefined
    save: (placement: AvatarPlacement) => boolean
    chrome: readonly HTMLElement[]
    background?: HomeBackgroundOptions & { preview: (award?: SeasonBackgroundAward) => void }
  },
): HTMLButtonElement {
  let saved = normalizeAvatarPlacement(value)
  let draft = saved
  let editing = false
  let savingBackground = false
  let savedBackground = background?.selected ?? null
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
  const backgroundPicker = background ? createHomeBackgroundPicker(background, background.preview) : undefined
  controls.append(smaller, larger, toggle, reset, cancel, done)
  toolbar.append(hint, controls)
  if (backgroundPicker) toolbar.append(backgroundPicker.element)
  toolbar.append(status)
  screen.append(toolbar)

  const clearGestures = attachAvatarGestures(stage, image, () => draft, preview, () => editing && !savingBackground)
  function begin(): void {
    if (editing) return
    editing = true
    status.textContent = ''
    if (backgroundPicker) backgroundPicker.input.value = savedBackground ?? ''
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
    if (savingBackground) return
    if (background) background.preview(background.awards.find(award => award.seasonId === savedBackground))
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
    if (savingBackground) return
    clearGestures()
    if (backgroundPicker && backgroundPicker.selected() !== savedBackground) {
      void saveBackground()
      return
    }
    finishPlacement()
  }
  async function saveBackground(): Promise<void> {
    if (!background || !backgroundPicker) return
    const selected = backgroundPicker.selected()
    savingBackground = true
    toolbar.inert = true
    status.textContent = 'Saving background…'
    try {
      await background.save(selected)
      savedBackground = selected
      savingBackground = false
      toolbar.inert = false
      finishPlacement()
    } catch (error) {
      savingBackground = false
      toolbar.inert = false
      status.textContent = error instanceof Error ? error.message : 'Background could not be saved. Try again.'
    }
  }
  function finishPlacement(): void {
    if (JSON.stringify(saved) !== JSON.stringify(draft) && !save(draft)) {
      status.textContent = 'Placement could not be saved. Try again.'
      return
    }
    saved = draft
    close()
  }
  bindPlacementKeyboard(screen, image, { enabled: () => editing && !savingBackground, close, read: () => draft, preview, resize })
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
