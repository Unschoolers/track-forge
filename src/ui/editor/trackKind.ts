import { ARCADE_KINDS } from '@/domain/playground/arcade'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { GAMES, type GameKind } from '@/ui/playground/catalog'
import { editorIcon } from './editorIcons'
import './arcadeEditor.css'

const LABELS = {
  race: 'Build a circuit or point-to-point race',
  'coin-rush': 'Place coins and set a time limit',
  'precision-jump': 'Build a ramp and place the target',
  'time-bomb': 'Set the fuse between checkpoints',
}

export type PickGame = (game?: GameKind) => void

export function trackTypes(choose: PickGame, selected?: GameKind, compact = false) {
  const list = createUiSurface('div', 'track-kinds', 'dense')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', 'Track type')
  const controls = new Map<string, HTMLButtonElement>()
  const select = (id: string) => {
    for (const [key, control] of controls) control.setAttribute('aria-pressed', String(id === key))
  }
  for (const kind of ['race', ...ARCADE_KINDS] as const) {
    const name = kind === 'race' ? 'Race' : GAMES[kind].name
    const control = button('', `kind-${kind}`, () => {
      if (compact) select(kind)
      choose(kind === 'race' ? undefined : kind)
    }, 'button track-kind')
    if (!compact) {
      const icon = editorIcon('race')
      if (kind !== 'race') {
        icon.replaceChildren(document.createElementNS('http://www.w3.org/2000/svg', 'path'))
        icon.firstElementChild?.setAttribute('d', GAMES[kind].icon)
      }
      control.append(icon)
    }
    control.append(element('strong', '', name))
    if (!compact) control.append(element('small', '', LABELS[kind]))
    controls.set(kind, control)
    list.append(control)
  }
  if (compact) select(selected ?? 'race')
  return list
}

export function createTrackKindModal(choose: PickGame, close: () => void) {
  const frame = createModalFrame('New track', 'Choose what to build.', close, 'track-kind-modal', 'dismiss')
  frame.body.append(trackTypes(choose))
  return frame.overlay
}
