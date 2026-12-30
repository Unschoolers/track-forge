import type { CarId } from '@/domain/model'
import { arcadeGarage, buildLabel } from './arcadeGarage'
import type { AppOverlay } from '@/application/appState'
import type { ArcadeClient } from '@/application/playground/arcadeClient'
import type { ArcadeCard, ArcadeBoard, ArcadeKind, ArcadeScore } from '@/domain/playground/arcade'
import type { PlaygroundLevel } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { gameChoices } from './controls'
import { DISTANCE_DECIMALS, GAMES, summary } from './catalog'
import { createPlaygroundHeader } from './hud'
import { arcadePreview } from './arcadePreview'
import './arcade.css'

type Selection = Extract<AppOverlay, { type: 'arcade' }>
const MS = 1000
const PRECISION = 3

function displayScore(kind: ArcadeKind, score: ArcadeScore) {
  const time = `${(score.timeMs / MS).toFixed(PRECISION)}s`
  switch (kind) {
    case 'time-bomb': return time
    case 'coin-rush': return `${score.count} · ${time}`
    case 'precision-jump': return `${score.distance.toFixed(DISTANCE_DECIMALS)} units`
  }
}

function showBoard(list: HTMLElement, kind: ArcadeKind, board: ArcadeBoard) {
  const heading = element('h3', 'results-heading', 'Leaderboard')
  list.replaceChildren(heading)
  if (board.best) list.append(element('strong', 'arcade-best', `Your best · ${displayScore(kind, board.best)}`),
    element('small', 'arcade-tune', buildLabel(board.best)))
  if (!board.entries.length) list.append(element('p', 'play-help', 'No verified scores yet.'))
  const rows = createUiSurface('ol', 'arcade-rows', 'dense')
  board.entries.forEach((entry, i) => {
    const row = element('li', entry.mine ? 'arcade-best' : '')
    row.append(element('span', '', String(i + 1)), element('span', '', entry.mine ? 'You' : entry.name),
      element('strong', '', displayScore(kind, entry)), element('small', 'arcade-tune', buildLabel(entry)))
    rows.append(row)
  })
  list.append(rows)
}

function gameTabs(card: ArcadeCard, live: readonly ArcadeCard[], controller: Pick<UiControllerPort, 'dispatch'>) {
  const games = gameChoices(card.kind, kind => {
    const selected = live.find(item => item.kind === kind)
    if (selected && card.kind !== kind) controller.dispatch({ type: 'open-arcade', card: selected })
  }, live.map(item => item.kind))
  if (live.length === 1) games.replaceChildren(element('strong', 'arcade-single', GAMES[card.kind].name))
  return games
}

export class ArcadePanel {
  readonly header = createPlaygroundHeader
  private selectedCar?: CarId
  private readonly submissions = new WeakMap<Selection, Promise<ArcadeBoard>>()

  constructor(private readonly client: ArcadeClient, private readonly live: readonly ArcadeCard[]) {}

  show(selection: Selection, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>, geometry: TrackGeometryService, close: () => void) {
    const { client, live } = this
    const card = selection.card ?? live[0]
    const frame = createModalFrame('Arcade', 'Each car uses its Garage tuning.', close, 'playground-modal arcade-modal', 'dismiss')
    const abort = new AbortController()
    const { signal } = abort
    const mounted = { element: frame.overlay, dispose: () => abort.abort() }
    if (!card || !client.active()) {
      frame.body.append(element('p', 'play-help', 'Reopen Arcade to refresh your account and courses.'))
      return mounted
    }
    const body = element('div', 'arcade-layout')
    const main = element('div', 'arcade-main')
    const feedback = element('p', 'play-feedback', 'Loading course…')
    feedback.setAttribute('role', 'status')
    const board = createUiSurface('section', 'arcade-board', 'dense')
    main.append(feedback)
    body.append(main, board)
    frame.body.append(gameTabs(card, live, controller), body)
    const state = controller.snapshot()
    const initial = this.selectedCar ?? state.preferences.car
    let ready: PlaygroundLevel | undefined
    const play = button(selection.result ? 'Play again' : 'Play', 'arcade-play', () => {
      if (ready && client.active() && !signal.aborted) controller.dispatch({ type: 'play-arcade', card, level: ready, car: this.selectedCar ?? initial })
    }, 'button button-primary')
    play.disabled = true
    frame.footer.append(play)
    this.loadBoard(selection, card, board, frame.footer, signal)
    void client.course(card, signal).then(level => {
      if (signal.aborted) return
      const result = selection.result
      feedback.textContent = result ? summary(level.rules, result) : ''
      feedback.dataset.tone = result?.outcome ?? ''
      main.append(arcadePreview(card.name, level, geometry), arcadeGarage(state, initial, car => { this.selectedCar = car }))
      ready = level
      play.disabled = false
    }).catch(() => {
      if (!signal.aborted) feedback.textContent = 'Course unavailable. Close Arcade and reopen it for the latest courses.'
    })
    return mounted
  }

  private loadBoard(selection: Selection, card: ArcadeCard, list: HTMLElement, footer: HTMLElement, signal: AbortSignal) {
    const { client, submissions } = this
    const status = element('p', 'play-help', 'Loading leaderboard…')
    status.setAttribute('role', 'status')
    const entries = element('div', 'arcade-entries')
    const ranked = client.ranked()
    list.append(status, entries)
    const post = button('Verify & post', 'arcade-submit', () => {
      if (submissions.has(selection) || signal.aborted) return
      const pending = client.submit(card, selection.proof)
      submissions.set(selection, pending)
      void verify(pending)
    })
    if (ranked && selection.proof !== undefined) footer.prepend(post)
    const submitted = submissions.get(selection)
    if (submitted !== undefined) return void verify(submitted)
    void client.board(card, signal).then(board => {
      if (signal.aborted || submissions.has(selection)) return
      status.textContent = ranked ? '' : 'Sign in to post a score.'
      showBoard(entries, card.kind, board)
    }).catch(() => {
      if (!signal.aborted && !submissions.has(selection)) status.textContent = 'Leaderboard unavailable.'
    })

    async function verify(request: Promise<ArcadeBoard>) {
      post.disabled = true
      post.textContent = 'Verifying…'
      status.textContent = 'Checking your run…'
      try {
        const board = await request
        if (signal.aborted) return
        status.textContent = 'Run verified. Your best score counts.'
        post.remove()
        showBoard(entries, card.kind, board)
      } catch (error) {
        submissions.delete(selection)
        if (signal.aborted) return
        console.warn('Arcade verification failed.', error)
        status.textContent = 'Score unconfirmed. Retry or reopen Arcade if this course changed.'
        post.textContent = 'Retry'
        post.disabled = false
      }
    }
  }
}
