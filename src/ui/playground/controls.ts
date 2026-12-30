import type { PlaygroundWorkshop } from '@/application/playground/workshop'
import { FUSE, type PlaygroundRules } from '@/domain/playground/model'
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

function secondsControl(name: string, value: number, min: number, max: number, change: (seconds: number) => void) {
  const row = element('label', 'play-clock')
  const output = element('strong', '', `${value} s`)
  const slider = element('input')
  slider.type = 'range'
  slider.min = String(min)
  slider.max = String(max)
  slider.value = String(value)
  slider.setAttribute('aria-label', name)
  slider.addEventListener('input', () => { output.textContent = `${slider.value} s` })
  slider.addEventListener('change', () => change(slider.valueAsNumber))
  row.append(element('span', '', name), slider, output)
  return row
}

export function fuseControls(rules: Extract<PlaygroundRules, {kind: 'time-bomb'}>, update: (rules: PlaygroundRules) => void) {
  const clock = element('div', 'play-clocks')
  clock.append(
    secondsControl('Fuse', rules.seconds, FUSE.min, FUSE.max, seconds => update({ ...rules, seconds })),
    secondsControl('Per gate', rules.bonus, 1, FUSE.maxBonus, bonus => update({ ...rules, bonus })),
  )
  return clock
}

export function mapButton(icon: 'fit' | 'undo' | 'redo' | 'clear', title: string, action: () => void) {
  const node = button('', `play-${icon}`, action, 'modal-close')
  node.setAttribute('aria-label', title)
  node.append(editorIcon(icon))
  return node
}
