import { PLAYGROUND_TIME_LIMIT } from '@/domain/playground/model'
import { button, createUiSurface, element } from '@/ui/dom'
import { type GameKind, GAMES } from './catalog'

const SVG_NS = 'http://www.w3.org/2000/svg'

export function gameIcon(id: GameKind) {
  const icon = document.createElementNS(SVG_NS, 'svg')
  const path = document.createElementNS(SVG_NS, 'path')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', GAMES[id].icon)
  icon.append(path)
  return icon
}

export function gameChoices(kind: GameKind, choose: (game: GameKind) => void, available?: readonly GameKind[]) {
  const tabs = createUiSurface('nav', 'play-games')
  tabs.setAttribute('aria-label', 'Mini-game')
  for (const id of Object.keys(GAMES)) {
    if (!isGame(id) || (available && !available.includes(id))) continue
    const game = GAMES[id]
    const control = button('', `play-${id}`, () => choose(id), 'button play-game')
    control.setAttribute('aria-pressed', String(id === kind))
    control.append(gameIcon(id), element('span', '', game.name))
    tabs.append(control)
  }
  return tabs
}

function isGame(id: string): id is GameKind {
  return Object.hasOwn(GAMES, id)
}

export function secondsControl(change: (seconds: number) => void, limits: { min: number; max: number } = PLAYGROUND_TIME_LIMIT) {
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
    input.min = String(limits.min)
    input.max = String(limits.max)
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
    field.setAttribute('aria-description', `${limits.min} to ${limits.max} seconds`)
    slider.setAttribute('aria-label', `${name} in seconds`)
    field.value = slider.value = String(value)
  }
  return { row, set }
}
