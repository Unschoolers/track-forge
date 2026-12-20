import type { AppSnapshot } from '@/application/appState'
import { cupTrackIds, cupRoundCount, cupDisplayName, unfinishedCup } from '@/application/race/circuitCup'
import type { CarId } from '@/domain/model'
import { isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { createHomeHeroIcon } from '@/ui/components/homeNavigationIcon'
import { createHomeTrackIcon } from '@/ui/components/homeTrackIcon'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { HomeActions } from './homeScreen'

export type HomeMode = 'solo' | 'cup' | 'multiplayer'

type HomeCupTheme = { readonly car?: CarId; readonly subtitle: string }

function homeCupTheme(state: AppSnapshot, now: number): HomeCupTheme {
  const menu = state.weeklyCupMenu
  if (menu?.status === 'ready') {
    const configuration = menu.configuration
    const window = configuration.effectiveWindow ?? configuration.snapshot
    if (now >= window.startsAt && now < window.endsAt) {
      return { car: configuration.snapshot.car, subtitle: cupDisplayTitle(configuration) }
    }
  }
  const week = weeklyCupId(now)
  if (state.quests?.source === 'cloud') {
    const car = state.quests.ledger.weekly.id === week ? state.quests.featuredPaintCar : undefined
    return car ? { car, subtitle: 'Weekly prizes' } : { subtitle: 'Weekly prizes' }
  }
  if (!isWeeklyCupId(week)) return { subtitle: 'Weekly prizes' }
  const cup = weeklyCup(week)
  return { car: cup.car, subtitle: cup.title }
}

function primary(label: string, id: string, open: () => void, icon: SVGSVGElement) {
  const action = createMenuAction(label, id, open, 'primary')
  action.classList.add('home-start')
  action.prepend(icon)
  return action
}

function soloPanel(state: AppSnapshot, actions: HomeActions) {
  const panel = createUiSurface('div', 'home-mode-panel', 'dense')
  const name = state.raceAgainTrackName
  if (name) {
    const choose = createMenuAction('', 'race', actions.race)
    choose.classList.add('home-track-selector')
    choose.setAttribute('aria-label', `Choose track · ${name}`)
    const arrow = element('span', 'home-track-chevron', '⌄')
    arrow.setAttribute('aria-hidden', 'true')
    choose.append(createHomeTrackIcon(state, actions.geometry), element('strong', 'home-track-name', name), arrow)
    const repeat = primary('Race again', 'race-again', actions.raceAgain, createHomeHeroIcon('race'))
    repeat.setAttribute('aria-label', `Race again · ${name}`)
    panel.append(choose, repeat)
  } else {
    panel.append(element('span', 'home-mode-detail', 'Choose a track to race'),
      primary('Race', 'race', actions.race, createHomeHeroIcon('race')))
  }
  return panel
}

function cupPanel(state: AppSnapshot, open: (() => void) | undefined, resume: (() => void) | undefined) {
  const panel = createUiSurface('div', 'home-mode-panel home-cup', 'dense')
  const checkpoint = unfinishedCup(state.cupProgress?.checkpoint)
  if (checkpoint && resume) {
    const name = cupDisplayName(cupTrackIds(checkpoint), checkpoint.weeklyId)
    const progress = `${checkpoint.rounds.length}/${cupRoundCount(checkpoint)} races complete`
    const summary = open ? createMenuAction('', 'arcade-cup', open) : element('span')
    summary.classList.add('home-mode-detail', 'home-cup-summary')
    summary.append(element('strong', 'home-track-name', name), element('span', '', progress))
    if (open) summary.setAttribute('aria-label', `All Cups · ${name} · ${progress}`)
    const action = primary('Resume Cup', 'resume-cup', resume, createHomeHeroIcon('cup'))
    action.setAttribute('aria-label', `Resume ${name} · ${progress}`)
    panel.append(summary, action)
  } else if (open) {
    const theme = homeCupTheme(state, Date.now())
    const action = primary('Open Cup', 'arcade-cup', open, createHomeHeroIcon('cup'))
    if (theme.car) panel.dataset.featuredCar = theme.car
    const detail = element('div', 'home-mode-detail')
    detail.append(element('span', 'home-event', 'Weekly event'), element('strong', 'home-track-name', theme.subtitle))
    panel.append(detail, action)
  }
  return panel
}

function multiplayerPanel(open: () => void) {
  const panel = createUiSurface('div', 'home-mode-panel', 'dense')
  panel.append(element('span', 'home-mode-detail', 'Host or join a nearby race'),
    primary('Open multiplayer', 'nearby', open, createRaceIcon('nearby', 'home-hero-icon')))
  return panel
}

/** Local selection only. Opening a destination always requires an explicit action. */
export function createHomePlay(state: AppSnapshot, actions: HomeActions) {
  const play = createUiSurface('section', 'home-play', 'dense')
  play.setAttribute('aria-label', 'Play')
  const modes = createUiSurface('div', 'home-modes')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', 'Race mode')
  const panels = new Map<HomeMode, { control: HTMLButtonElement; panel: HTMLElement }>()
  function select(mode: HomeMode) {
    for (const [key, { control, panel }] of panels) {
      control.setAttribute('aria-pressed', String(key === mode))
      panel.hidden = key !== mode
    }
    if (actions.lobby) actions.lobby.mode = mode
  }
  function add(mode: HomeMode, label: string, panel: HTMLElement) {
    const control = createMenuAction(label, `home-mode-${mode}`, () => select(mode))
    if (panel.querySelector('[data-action="resume-cup"]')) {
      control.classList.add('home-resumable')
      control.title = 'Cup in progress'
    }
    modes.append(control)
    panels.set(mode, { control, panel })
    play.append(panel)
  }
  add('solo', 'Solo', soloPanel(state, actions))
  if (actions.cup || (actions.resumeCup && unfinishedCup(state.cupProgress?.checkpoint))) {
    add('cup', 'Cup', cupPanel(state, actions.cup, actions.resumeCup))
  }
  if (actions.nearby) add('multiplayer', 'Multiplayer', multiplayerPanel(actions.nearby))
  const initial = actions.lobby?.mode
  select(initial && panels.has(initial) ? initial : 'solo')
  if (panels.size > 1) play.prepend(modes)
  return play
}
