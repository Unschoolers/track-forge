import {
  AVATAR_SCALE_MAX, AVATAR_SCALE_MIN, DEFAULT_AVATAR_PLACEMENT,
  normalizeAvatarPlacement, normalizeAvatarPlacements,
  type AvatarPlacement, type AvatarPlacements, type AvatarScreen,
} from '@/application/avatarPlacement'
import { button, createUiSurface, element } from '@/ui/dom'
import { applyAvatarPlacement, createAvatarSticker } from '@/ui/components/avatarSticker'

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

/** No global listeners, timers or rendering loop. Persist only a completed gesture. */
function attachGestures(
  stage: HTMLElement, image: HTMLImageElement, read: () => AvatarPlacement,
  preview: (value: AvatarPlacement) => void, commit: () => void,
): void {
  const points = new Map<number, Point>()
  let baseline: Gesture | undefined
  let original: AvatarPlacement | undefined
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || image.hidden || points.size >= 2) return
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
    const changed = original && JSON.stringify(original) !== JSON.stringify(read())
    original = undefined
    if (changed) commit()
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
}

export function createAvatarStickerEditor(
  artwork: string, value: AvatarPlacements | undefined,
  save: (placements: AvatarPlacements) => void,
  initialScreen: AvatarScreen = 'home',
  selectScreen: (screen: AvatarScreen) => void = () => undefined,
): HTMLElement {
  let placements = normalizeAvatarPlacements(value)
  let screen = initialScreen
  let draft = placements[screen]
  const section = createUiSurface('section', 'setup-section avatar-sticker-editor', 'dense')
  section.append(element('h3', 'setup-label', 'Customize appearance'),
    element('p', 'modal-subtitle', 'Move or pinch your racer sticker, or use the sliders. Each screen is saved separately.'))
  const tabs = element('div', 'choice-row')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', 'Avatar screen')
  const stage = createUiSurface('div', 'avatar-sticker-stage', 'artwork')
  const image = createAvatarSticker(artwork, 'avatar-sticker-edit-image', draft)
  stage.append(image)
  const guide = element('div', 'avatar-sticker-guide')
  guide.setAttribute('aria-hidden', 'true')
  stage.append(guide)
  const hiddenMessage = element('span', 'avatar-sticker-hidden', 'Avatar hidden')
  stage.append(hiddenMessage)
  const controls = element('div', 'avatar-sticker-controls')
  const sliders = new Map<'scale' | 'x' | 'y', HTMLInputElement>()
  const outputs = new Map<'scale' | 'x' | 'y', HTMLOutputElement>()
  const choices = new Map<AvatarScreen, HTMLButtonElement>()
  function render(): void {
    applyAvatarPlacement(image, draft)
    stage.dataset.avatarScreen = screen
    hiddenMessage.hidden = !draft.hidden
    for (const [key, input] of sliders) {
      input.value = String(draft[key])
      input.disabled = draft.hidden
      const output = outputs.get(key)
      if (output) output.value = `${Math.round(draft[key] * 100)}%`
    }
    for (const [key, choice] of choices) {
      choice.classList.toggle('active', key === screen)
      choice.setAttribute('aria-pressed', String(key === screen))
    }
    toggle.textContent = draft.hidden ? 'Show avatar' : 'Hide avatar'
    toggle.setAttribute('aria-pressed', String(draft.hidden))
  }
  function preview(next: AvatarPlacement): void {
    draft = normalizeAvatarPlacement(next)
    render()
  }
  function commit(): void {
    placements = { ...placements, [screen]: draft }
    save(placements)
  }
  for (const [key, label] of [['home', 'Home'], ['start', 'Start screen']] as const) {
    const choice = button(label, `avatar-screen-${key}`, () => {
      screen = key
      selectScreen(key)
      preview(placements[key])
    }, 'setup-choice')
    choices.set(key, choice)
    tabs.append(choice)
  }
  for (const [key, label, min, max] of [
    ['scale', 'Size', AVATAR_SCALE_MIN, AVATAR_SCALE_MAX],
    ['x', 'Horizontal position', 0, 1],
    ['y', 'Vertical position', 0, 1],
  ] as const) {
    const row = element('label', 'avatar-sticker-slider')
    const caption = element('span', 'avatar-sticker-slider-label', label)
    const output = element('output')
    const input = element('input')
    input.type = 'range'
    input.min = String(min)
    input.max = String(max)
    input.step = '.01'
    input.setAttribute('aria-label', label)
    input.dataset.action = `avatar-${key}`
    input.addEventListener('input', () => preview({ ...draft, [key]: Number(input.value) }))
    input.addEventListener('change', commit)
    sliders.set(key, input)
    outputs.set(key, output)
    caption.append(output)
    row.append(caption, input)
    controls.append(row)
  }
  const toolbar = element('div', 'choice-row')
  const toggle = button('Hide avatar', 'avatar-visibility', () => {
    preview({ ...draft, hidden: !draft.hidden })
    commit()
  }, 'button button-secondary')
  const reset = button('Reset placement', 'avatar-reset', () => {
    preview(DEFAULT_AVATAR_PLACEMENT)
    commit()
  }, 'button button-secondary')
  toolbar.append(toggle, reset)
  section.append(tabs, stage, controls, toolbar)
  attachGestures(stage, image, () => draft, preview, commit)
  render()
  return section
}
