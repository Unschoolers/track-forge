import type { AppSnapshot } from '@/application/appState'
import { cupTrackIds, cupRoundCount, cupDisplayName, unfinishedCup } from '@/application/race/circuitCup'
import { formatCupTimeLeft, homeCupTheme, type HomeCupTheme } from './homeCupEvent'
import { createHomeHeroIcon } from '@/ui/components/homeNavigationIcon'
import { createHomeTrackIcon } from '@/ui/components/homeTrackIcon'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { HomeActions, HomeMode } from './homeActions'

function primary(label: string, id: string, open: () => void, icon: SVGSVGElement, detail?: string) {
  const action = createMenuAction('', id, open, 'primary')
  action.classList.add('home-start')
  const copy = element('span', 'home-start-copy')
  copy.append(element('strong', 'home-start-label', label))
  if (detail) copy.append(element('span', 'home-mode-detail home-track-name', detail))
  action.setAttribute('aria-label', label)
  action.append(icon, copy)
  return action
}

function soloPanel(state: AppSnapshot, actions: HomeActions) {
  const panel = createUiSurface('div', 'home-mode-panel', 'dense')
  const name = state.raceAgainTrackName
  const flag = createHomeHeroIcon('race')
  if (name) {
    const repeat = primary('Race again', 'race-again', actions.raceAgain, flag, name)
    repeat.setAttribute('aria-label', `Race again · ${name}`)
    const outline = createHomeTrackIcon(state, actions.geometry)
    if (outline) repeat.append(outline)
    panel.append(repeat)
  } else panel.append(primary('Race', 'race', actions.race, flag, 'Choose a track to race'))
  if (state.playgroundAuthor && actions.drift) {
    const drift = createMenuAction('Drift', 'home-drift', actions.drift)
    drift.classList.add('home-drift')
    panel.append(drift)
  }
  return panel
}

function cupPanel(state: AppSnapshot, { cup: open, resumeCup: resume }: HomeActions, theme: HomeCupTheme) {
  const panel = createUiSurface('div', 'home-mode-panel home-cup', 'dense')
  const checkpoint = unfinishedCup(state.cupProgress?.checkpoint)
  if (checkpoint && resume) {
    const name = cupDisplayName(cupTrackIds(checkpoint), checkpoint.weeklyId)
    const progress = `${checkpoint.rounds.length}/${cupRoundCount(checkpoint)} races complete`
    const action = primary('Resume Cup', 'resume-cup', resume, createHomeHeroIcon('cup'), `${name} · ${progress}`)
    action.setAttribute('aria-label', `Resume ${name} · ${progress}`)
    panel.append(action)
    if (open) {
      const all = createMenuAction('All Cups', 'arcade-cup', open)
      all.setAttribute('aria-label', `All Cups · ${name} · ${progress}`)
      all.classList.add('home-cup-all')
      panel.classList.add('home-cup-resume')
      panel.append(all)
    }
  } else if (open) {
    const action = primary('Open Cup', 'arcade-cup', open, createHomeHeroIcon('cup'), theme.subtitle)
    action.setAttribute('aria-label', `Open Cup · ${theme.subtitle}`)
    if (theme.car) panel.dataset.featuredCar = theme.car
    panel.append(action)
  }
  return panel
}

function multiplayerPanel(open: () => void) {
  const panel = createUiSurface('div', 'home-mode-panel', 'dense')
  panel.append(primary('Open multiplayer', 'nearby', open, createRaceIcon('nearby', 'home-hero-icon'), 'Host or join a nearby race'))
  return panel
}

function arcadePanel(games: string, open: () => Promise<void>) {
  const panel = createUiSurface('div', 'home-mode-panel home-arcade', 'dense')
  const action = primary('Mini Games', 'home-arcade', () => void launch(), createRaceIcon('arcade', 'home-hero-icon'), games)
  // Use the visible label and live count together as the accessible button name.
  action.removeAttribute('aria-label')
  async function launch() {
    if (action.disabled || panel.hidden) return
    action.disabled = true
    try {
      await open()
    } catch (error) {
      console.error('Could not open Arcade.', error)
      const detail = action.querySelector('.home-track-name')
      if (detail) detail.textContent = 'Tap to retry'
    } finally {
      action.disabled = false
    }
  }
  panel.append(action)
  return panel
}

function decorateCupMode(control: HTMLButtonElement, endsAt?: number) {
  control.setAttribute('aria-label', 'Cup')
  control.prepend(createHomeHeroIcon('cup'))
  if (!endsAt) return
  const remaining = formatCupTimeLeft(endsAt, Date.now())
  if (!remaining) return
  const time = element('time', 'home-cup-time', remaining)
  time.dateTime = new Date(endsAt).toISOString()
  time.id = 'home-cup-time'
  control.setAttribute('aria-describedby', time.id)
  control.append(time)
}

/** One clock per mounted Home. An expired event must never display a stale countdown. */
export function bindHomeCupClock(screen: HTMLElement) {
  const clock = screen.querySelector<HTMLTimeElement>('.home-cup-time')
  if (!clock) return
  const deadline = Date.parse(clock.dateTime)
  const minute = 60_000
  let timer: number
  const refresh = () => {
    const now = Date.now()
    const remaining = formatCupTimeLeft(deadline, now)
    if (!remaining) {
      clock.parentElement?.removeAttribute('aria-describedby')
      clock.remove()
      return
    }
    if (clock.textContent !== remaining) clock.textContent = remaining
    timer = window.setTimeout(refresh, Math.min(minute, deadline - now))
  }
  refresh()
  return () => window.clearTimeout(timer)
}

/** Local selection only. Opening a destination always requires an explicit action. */
export function createHomePlay(state: AppSnapshot, actions: HomeActions) {
  const play = createUiSurface('section', 'home-play', 'dense')
  play.setAttribute('aria-label', 'Play')
  const modes = createUiSurface('div', 'home-modes')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', 'Race mode')
  const panels = new Map<HomeMode, { control: HTMLButtonElement; panel: HTMLElement }>()
  let selected = actions.lobby?.mode ?? 'solo'
  function select(mode: HomeMode) {
    selected = mode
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
    return control
  }
  function sync() {
    select(panels.has(selected) ? selected : 'solo')
    modes.dataset.modeCount = String(panels.size)
    if (panels.size <= 1) modes.remove()
    else if (!modes.parentElement) play.prepend(modes)
  }
  add('solo', 'Solo', soloPanel(state, actions))
  if (actions.cup || (actions.resumeCup && unfinishedCup(state.cupProgress?.checkpoint))) {
    const theme = homeCupTheme(state, Date.now())
    const control = add('cup', 'Cup', cupPanel(state, actions, theme))
    decorateCupMode(control, control.classList.contains('home-resumable') ? undefined : theme.endsAt)
  }
  if (actions.nearby) add('multiplayer', 'Multiplayer', multiplayerPanel(actions.nearby))
  actions.bindArcade?.((count, open) => {
    const arcade = panels.get('arcade')
    const games = count === 1 ? '1 game available' : `${count} games available`
    if (arcade && count > 0) {
      const detail = arcade.panel.querySelector('.home-track-name')
      if (detail && detail.textContent !== games) detail.textContent = games
      return
    }
    if (arcade) {
      arcade.control.remove()
      arcade.panel.remove()
      panels.delete('arcade')
    } else if (count > 0) add('arcade', 'Arcade', arcadePanel(games, open))
    else return
    sync()
  })
  sync()
  return play
}
