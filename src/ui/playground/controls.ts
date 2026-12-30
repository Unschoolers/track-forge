import type { PlaygroundWorkshop } from '@/application/playground/workshop'
import { PLAYGROUND_TIME_LIMIT } from '@/domain/playground/model'
import { button, createUiSurface, element } from '@/ui/dom'
import { editorIcon } from '@/ui/editor/editorIcons'
import { type GameKind, GAMES } from './catalog'

const SVG_NS = 'http://www.w3.org/2000/svg'

export function gameChoices(kind: GameKind, choose: (game: GameKind) => void, available?: readonly GameKind[]) {
  const tabs = createUiSurface('nav', 'play-games')
  tabs.setAttribute('aria-label', 'Mini-game')
  for (const id of Object.keys(GAMES)) {
    if (!isGame(id) || (available && !available.includes(id))) continue
    const game = GAMES[id]
    const control = button('', `play-${id}`, () => choose(id), 'button play-game')
    const icon = document.createElementNS(SVG_NS, 'svg')
    const path = document.createElementNS(SVG_NS, 'path')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    path.setAttribute('d', game.icon)
    icon.append(path)
    control.setAttribute('aria-pressed', String(id === kind))
    control.append(icon, element('span', '', game.name))
    tabs.append(control)
  }
  return tabs
}

function isGame(id: string): id is GameKind {
  return Object.hasOwn(GAMES, id)
}

export function levelChooser(workshop: PlaygroundWorkshop, name: string, choose: (value: PlaygroundWorkshop['source']) => void) {
  const label = element('label', 'editor-menu-setting play-source')
  const surface = element('span', 'editor-menu-select-surface')
  const select = element('select', 'editor-menu-select')
  select.dataset.action = 'play-level'
  select.append(new Option('Starter course', 'starter'), new Option(`Draft · ${name}`, 'draft'))
  if (workshop.saved) select.append(new Option(`Saved · ${workshop.saved.name}`, 'saved'))
  select.value = workshop.source
  select.addEventListener('change', () => {
    const value = select.value
    if (value === 'starter' || value === 'draft' || value === 'saved') choose(value)
  })
  surface.append(select)
  label.append(element('span', 'visually-hidden', 'Level'), surface)
  return label
}

export function secondsControl(change: (seconds: number) => void) {
  const row = element('div', 'play-clock')
  const label = element('label')
  const field = element('input', 'name-input')
  field.id = 'play-seconds'
  field.type = 'number'
  field.inputMode = 'numeric'
  field.required = true
  label.htmlFor = field.id
  const slider = element('input')
  slider.type = 'range'
  for (const input of [field, slider]) {
    input.min = String(PLAYGROUND_TIME_LIMIT.min)
    input.max = String(PLAYGROUND_TIME_LIMIT.max)
    input.step = '1'
  }
  field.addEventListener('focus', () => field.select())
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') field.blur()
  })
  field.addEventListener('change', () => {
    if (!field.validity.valid) {
      field.reportValidity()
      field.value = slider.value
      return
    }
    change(field.valueAsNumber)
  })
  slider.addEventListener('input', () => { field.value = slider.value })
  slider.addEventListener('change', () => change(slider.valueAsNumber))
  const unit = element('span', '', 's')
  unit.setAttribute('aria-hidden', 'true')
  row.append(label, slider, field, unit)
  function set(name: string, value: number) {
    label.textContent = name
    field.setAttribute('aria-label', name)
    field.setAttribute('aria-description', '1 to 300 seconds')
    slider.setAttribute('aria-label', `${name} in seconds`)
    field.value = slider.value = String(value)
  }
  return { row, set }
}

export function mapButton(icon: 'fit' | 'undo' | 'redo' | 'clear', title: string, action: () => void) {
  const node = button('', `play-${icon}`, action, 'modal-close')
  node.setAttribute('aria-label', title)
  node.append(editorIcon(icon))
  return node
}
