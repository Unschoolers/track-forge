import { TOPPER_COLORS, TOPPER_ICONS, type PlayerIdentity, type TopperColor, type TopperIcon } from '@/application/multiplayer/playerIdentity'
import { TOPPER_ATLAS_COLUMNS, TOPPER_ATLAS_ROWS, TOPPER_ATLAS_URL, topperAtlasFrame } from '@/presentation/topperAtlas'
import { button, createUiSurface, element } from '@/ui/dom'

const FULL_PERCENT = 100

export function createTopperMarker(identity: PlayerIdentity): HTMLSpanElement {
  const marker = element('span', 'topper-marker')
  const frame = topperAtlasFrame(identity)
  const column = frame % TOPPER_ATLAS_COLUMNS
  const row = Math.floor(frame / TOPPER_ATLAS_COLUMNS)
  marker.style.backgroundSize = `${TOPPER_ATLAS_COLUMNS * FULL_PERCENT}% ${TOPPER_ATLAS_ROWS * FULL_PERCENT}%`
  marker.style.backgroundImage = `url("${TOPPER_ATLAS_URL}")`
  marker.style.backgroundPosition = `${column * FULL_PERCENT / (TOPPER_ATLAS_COLUMNS - 1)}% ${row * FULL_PERCENT / (TOPPER_ATLAS_ROWS - 1)}%`
  marker.setAttribute('aria-hidden', 'true')
  return marker
}

function choiceGroup(label: string, className: string): HTMLElement {
  const group = createUiSurface('div', `topper-options ${className}`, 'dense')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  return group
}

/** Choices retain their DOM nodes while the draft changes, preserving keyboard focus. */
export function createTopperChoices(initial: PlayerIdentity, change: (identity: PlayerIdentity) => void): HTMLElement {
  let draft = initial
  const root = element('div', 'topper-choices')
  const icons = choiceGroup('Topper icon', 'topper-icons')
  const colors = choiceGroup('Topper color', 'topper-colors')
  const sync = () => {
    for (const choice of root.querySelectorAll<HTMLButtonElement>('button')) {
      const selected = choice.dataset.icon === draft.icon || choice.dataset.color === draft.color
      choice.classList.toggle('active', selected)
      choice.setAttribute('aria-pressed', String(selected))
      const icon = choice.dataset.icon as TopperIcon | undefined
      const marker = choice.querySelector('.topper-marker')
      if (icon) marker?.replaceWith(createTopperMarker({ icon, color: draft.color }))
    }
  }
  const update = (identity: PlayerIdentity) => {
    draft = identity
    sync()
    change(draft)
  }
  for (const icon of Object.keys(TOPPER_ICONS) as TopperIcon[]) {
    const choice = button('', `topper-icon-${icon}`, () => update({ ...draft, icon }), 'setup-choice topper-choice')
    choice.dataset.icon = icon
    choice.setAttribute('aria-label', `${TOPPER_ICONS[icon]} topper`)
    choice.title = TOPPER_ICONS[icon]
    choice.append(createTopperMarker({ ...initial, icon }), element('span', 'topper-choice-label', TOPPER_ICONS[icon]))
    icons.append(choice)
  }
  for (const color of Object.keys(TOPPER_COLORS) as TopperColor[]) {
    const choice = button('', `topper-color-${color}`, () => update({ ...draft, color }), 'setup-choice topper-choice topper-color-choice')
    choice.dataset.color = color
    choice.style.setProperty('--topper-choice-color', `#${TOPPER_COLORS[color].toString(16).padStart(6, '0')}`)
    choice.setAttribute('aria-label', `${color} topper color`)
    choice.append(element('span', 'topper-swatch'), element('span', 'topper-choice-label', color))
    colors.append(choice)
  }
  root.append(element('h3', 'setup-label', 'Icon'), icons, element('h3', 'setup-label', 'Color'), colors)
  sync()
  return root
}

