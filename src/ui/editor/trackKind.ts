import type { RouteKind } from '@/domain/model'
import { ARCADE_KINDS } from '@/domain/playground/arcade'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { GAMES, type GameKind } from '@/ui/playground/catalog'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { editorIcon } from './editorIcons'
import './arcadeEditor.css'

const ROUTES = {
  circuit: { name: 'Circuit', hint: 'Race laps around a loop' },
  'point-to-point': { name: 'Point to point', hint: 'Separate start and finish' },
}

export type PickTrack = (routeKind: RouteKind, game?: GameKind) => void

function choices<T extends string>(label: string, options: readonly T[], selected: T,
  render: (option: T, control: HTMLButtonElement) => void, choose: (option: T) => void) {
  const list = createUiSurface('div', 'track-kinds', 'dense')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', label)
  const controls = new Map<T, HTMLButtonElement>()
  const select = (id: T) => {
    for (const [key, control] of controls) control.setAttribute('aria-pressed', String(id === key))
  }
  for (const option of options) {
    const control = button('', `kind-${option}`, () => {
      select(option)
      choose(option)
    }, 'button toggle-button track-kind')
    render(option, control)
    controls.set(option, control)
    list.append(control)
  }
  select(selected)
  return list
}

function routeLabel(allowGames: boolean, kind: RouteKind, control: HTMLButtonElement) {
  const { name, hint } = ROUTES[kind]
  const detail = allowGames && kind === 'point-to-point' ? 'Standard race or mini-game' : hint
  control.append(editorIcon(kind), element('strong', '', name), element('small', '', detail))
}

type TrackMode = GameKind | 'race' | 'drift'

function gameLabel(kind: TrackMode, control: HTMLButtonElement) {
  if (kind === 'drift') {
    control.append(createRaceIcon('drift', 'editor-icon'), element('strong', '', 'Drift'))
    return
  }
  const icon = editorIcon('start')
  if (kind !== 'race') icon.firstElementChild?.setAttribute('d', GAMES[kind].icon)
  control.append(icon, element('strong', '', kind === 'race' ? 'Standard race' : GAMES[kind].name))
}

export function trackPicker(allowGames: boolean, initialRoute: RouteKind, initialGame?: GameKind, allowDrift = false) {
  let drift = false
  let game = initialGame
  let routeKind: RouteKind = game ? 'point-to-point' : initialRoute
  const picker = createUiSurface('div', 'track-picker', 'dense')
  const modes = createUiSurface('div', 'track-modes', 'dense')
  const showModes = () => {
    modes.replaceChildren()
    const options: TrackMode[] = ['race']
    if (allowDrift) options.push('drift')
    if (allowGames && routeKind === 'point-to-point') options.push(...ARCADE_KINDS)
    if (options.length === 1) return
    const label = allowDrift ? 'Race type' : 'Game'
    modes.append(element('span', 'name-label', label),
      choices(label, options, game ?? 'race', gameLabel, next => {
        drift = next === 'drift'
        game = next === 'race' || next === 'drift' ? undefined : next
      }))
  }
  const label = (kind: RouteKind, control: HTMLButtonElement) => routeLabel(allowGames, kind, control)
  if (!initialGame) picker.append(choices('Route type', ['circuit', 'point-to-point'], routeKind, label, next => {
    if (routeKind === next) return
    routeKind = next
    game = undefined
    drift = false
    showModes()
  }))
  showModes()
  picker.append(modes)
  return { picker, read: () => ({ routeKind, game, drift }) }
}

export function createTrackKindModal(choose: PickTrack, close: () => void, allowGames: boolean,
  drawDrift?: (route: RouteKind) => void) {
  const frame = createModalFrame('New track', 'Choose a route.', close, 'track-kind-modal', 'dismiss')
  const options = trackPicker(allowGames, 'circuit', undefined, !!drawDrift)
  frame.body.append(options.picker)
  frame.footer.append(button('Create track', 'create-draft', () => {
    const { routeKind, game, drift } = options.read()
    if (drift && drawDrift) drawDrift(routeKind)
    else choose(routeKind, game)
  }, 'button button-primary'))
  return frame.overlay
}
