import './playground.css'
import type { PlaygroundRun } from '@/domain/playground/model'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { createUiSurface, element } from '@/ui/dom'
import { createHudChrome, editAction, type createRaceHudHeader } from '@/ui/screens/raceHudHeader'
import { setAttributeIfChanged, setTextIfChanged } from '@/ui/screens/raceHudDom'
import { dot, levelMap } from './map'
import { DISTANCE_DECIMALS, GAMES } from './catalog'
import { gameIcon } from './controls'

const HALF_TURN_DEGREES = 180
const DEGREES_PER_RADIAN = HALF_TURN_DEGREES / Math.PI
const ALERT_SECONDS = 5
const RADAR_ARROW = 'M1.8 0 -1.1 -1 -.6 0 -1.1 1Z'

function objectiveRadar(game: PlaygroundRun, initial: RaceSessionSnapshot) {
  const { state, track } = initial
  if (!state || !track) throw new Error('Playground requires an active preview.')
  const root = element('div', 'race-minimap')
  const map = levelMap(state.path, game.rules, track, true)
  const player = document.createElementNS(map.svg.namespaceURI, 'path')
  player.setAttribute('data-play', 'player')
  player.setAttribute('d', RADAR_ARROW)
  const spawn = state.path.points[state.startPathIndex]
  if (spawn) map.svg.append(dot(spawn, map.unit, 'start'))
  map.svg.append(player)
  root.append(map.svg)
  let collected = game.read().collected
  if (collected.size) map.draw(game.rules, collected)
  const update = (snapshot: RaceSessionSnapshot) => {
    const car = snapshot.state?.vehicles[0]
    if (!car) return
    const degrees = car.angle * DEGREES_PER_RADIAN
    setAttributeIfChanged(player, 'transform', `translate(${Math.round(car.x)} ${Math.round(car.y)}) rotate(${Math.round(degrees)}) scale(${map.unit})`)
    const seen = game.read().collected
    if (seen === collected) return
    map.draw(game.rules, seen)
    collected = seen
  }
  return { element: root, update }
}

function counter(game: PlaygroundRun, snapshot: RaceSessionSnapshot): string {
  const { rules } = game
  const progress = game.read()
  if (rules.kind === 'precision-jump') {
    const car = snapshot.state?.vehicles[0]
    return car ? String(Math.round(Math.hypot(car.x - rules.target.x, car.y - rules.target.y))) : '—'
  }
  if (rules.kind === 'coin-rush') return String(progress.count)
  const total = snapshot.state?.timingGates?.length ?? 0
  return `${progress.count}/${total}`
}

function landingScore(hud: HTMLElement, game: PlaygroundRun) {
  let panel: HTMLElement | undefined
  return () => {
    const { distance, outcome } = game.read()
    if (distance === undefined) {
      if (panel) {
        panel.remove()
        panel = undefined
        delete hud.dataset.landing
      }
      return
    }
    if (panel) return
    hud.dataset.landing = outcome
    panel = createUiSurface('div', 'hud-card landing-score', 'live')
    panel.setAttribute('role', 'status')
    const result = element('span', 'landing-verdict', outcome === 'complete' ? 'On target' : 'Missed')
    result.prepend(gameIcon('precision-jump'))
    const value = element('strong', 'race-lap-value', distance.toFixed(DISTANCE_DECIMALS))
    panel.append(result, value, element('span', 'landing-unit', 'units from center'))
    hud.append(panel)
  }
}

export const createPlaygroundHeader: typeof createRaceHudHeader = (session, pauseRace, edit) => {
  const initial = session.snapshot()
  const game = initial.setup?.playground
  if (!game) throw new Error('Missing mini-game session.')
  const { hud, fps, pause, minimap } = createHudChrome(session, pauseRace, objectiveRadar(game, initial))
  const position = createUiSurface('div', 'hud-card race-position', 'live')
  const timing = createUiSurface('div', 'hud-card race-timing', 'live')
  const stats = element('div', 'race-lap-line')
  const score = element('strong', 'race-lap-value')
  const clock = element('strong', 'race-clock')
  const info = GAMES[game.rules.kind]
  stats.append(element('span', 'label', info.counter), score)
  if (edit && !initial.setup?.arcade) position.append(editAction(edit))
  position.append(stats)
  timing.append(element('span', 'label', info.name.toUpperCase()), clock)
  hud.append(position, timing, pause, minimap.element, fps)
  const landing = game.rules.kind === 'precision-jump' ? landingScore(hud, game) : undefined
  const renderRaceTiming = (snapshot: RaceSessionSnapshot) => {
    landing?.()
    const remaining = game.read().remaining
    setTextIfChanged(score, counter(game, snapshot))
    setTextIfChanged(clock, `${remaining.toFixed(1)} s`)
    setAttributeIfChanged(clock, 'data-urgent', String(remaining <= ALERT_SECONDS))
  }
  return { element: hud, fps, minimap, renderRacePosition: () => undefined, renderRaceTiming }
}
