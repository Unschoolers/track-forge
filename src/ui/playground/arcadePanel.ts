import type { AppOverlay } from '@/application/appState'
import type { ArcadeClient } from '@/application/playground/arcadeClient'
import { verifyArcadeScore } from '@/application/playground/arcadeVerification'
import type { CarId } from '@/domain/model'
import type { ArcadeBoard, ArcadeCard } from '@/domain/playground/arcade'
import type { PlaygroundLevel } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createHomeHeroIcon } from '@/ui/components/homeNavigationIcon'
import { button, element, statusText } from '@/ui/dom'
import { createModalFrame, type ModalFrame } from '@/ui/modals/modalFrame'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { arcadeGarage } from './arcadeGarage'
import { arcadeChallenge } from './arcadePreview'
import { arcadeStandings } from './arcadeStandings'
import { GAMES, summary } from './catalog'
import { gameChoices } from './controls'
import { createPlaygroundHeader } from './hud'
import './arcade.css'

type Selection = Extract<AppOverlay, { type: 'arcade' }>
type Controller = Pick<UiControllerPort, 'dispatch' | 'snapshot'>

function gameTabs(card: ArcadeCard, live: readonly ArcadeCard[], controller: Controller) {
  const games = gameChoices(card.kind, kind => {
    const selected = live.find(item => item.kind === kind)
    if (selected && card.kind !== kind) controller.dispatch({ type: 'open-arcade', card: selected })
  }, live.map(item => item.kind))
  if (live.length === 1) games.replaceChildren(element('strong', 'arcade-single', GAMES[card.kind].name))
  return games
}

type CheckState = 'verifying' | 'failed' | 'verified' | 'expired'

function verificationStatus(frame: ModalFrame, name: string, onRetry: () => void) {
  const pending = element('div', 'arcade-check')
  pending.setAttribute('role', 'status')
  const title = element('strong', '', 'Verifying your run…')
  const detail = element('span', '', name)
  pending.append(createHomeHeroIcon('cup'), title, detail)
  const retry = button('Retry', 'arcade-submit', onRetry, 'button button-primary')
  const subtitle = frame.header.querySelector('.modal-subtitle')

  function display(status: CheckState) {
    frame.overlay.dataset.check = status
    retry.remove()
    if (status === 'verified') {
      if (subtitle) subtitle.textContent = 'Run verified. Best score counts.'
    } else if (status === 'expired') {
      title.textContent = 'Account changed'
      detail.textContent = 'Close Arcade and reopen it to refresh your courses.'
    } else if (status === 'failed') {
      title.textContent = 'Score unconfirmed'
      detail.textContent = 'Retry to verify your run, or close Arcade to leave without confirmation.'
      frame.footer.append(retry)
    } else {
      title.textContent = 'Verifying your run…'
      detail.textContent = name
    }
  }
  return { pending, display }
}

export class ArcadePanel {
  readonly header = createPlaygroundHeader
  private selectedCar?: CarId

  constructor(private readonly client: ArcadeClient, private readonly live: readonly ArcadeCard[]) {}

  show(selection: Selection, controller: Controller, geometry: TrackGeometryService, close: () => void) {
    const { client, live } = this
    const card = selection.card ?? live[0]
    const subtitle = client.ranked() ? 'Verified scores post automatically.' : 'Sign in to post a score.'
    const frame = createModalFrame('Arcade', subtitle, close, 'playground-modal arcade-modal', 'dismiss')
    const abort = new AbortController()
    const mounted = { element: frame.overlay, dispose: () => abort.abort() }
    if (!card || !client.active()) {
      frame.body.append(element('p', 'play-help', 'Reopen Arcade to refresh your account and courses.'))
      return mounted
    }
    frame.header.append(gameTabs(card, live, controller))
    const { signal } = abort
    const state = controller.snapshot()
    const initial = this.selectedCar ?? state.preferences.car
    const challenge = arcadeChallenge(card.name, geometry)
    const feedback = statusText('play-feedback')
    const standings = arcadeStandings(card.kind, state)
    const check = verificationStatus(frame, card.name, () => load(true))
    const layout = element('div', 'arcade-layout')
    standings.section.prepend(feedback)
    const main = element('div', 'arcade-main')
    main.append(challenge.preview, arcadeGarage(state, initial, controller, car => { this.selectedCar = car }))
    layout.append(main, standings.section)
    frame.body.append(check.pending, layout)

    let ready: PlaygroundLevel | undefined
    let checking = false
    const play = button(selection.result ? 'Play again' : 'Play', 'arcade-play', () => {
      if (ready && client.active() && !signal.aborted && !checking) {
        controller.dispatch({ type: 'play-arcade', card, level: ready, car: this.selectedCar ?? initial })
      }
    }, 'button button-primary')
    play.prepend(createHomeHeroIcon('race'))
    play.disabled = true
    frame.footer.append(play)

    function setCheck(status: CheckState) {
      checking = status !== 'verified'
      check.display(status)
      if (checking) check.pending.append(feedback)
      else standings.section.prepend(feedback)
      layout.setAttribute('aria-busy', String(status === 'verifying'))
      for (const control of frame.overlay.querySelectorAll('button')) control.disabled = status === 'verifying'
      play.disabled = checking || !ready
    }

    function current() {
      if (signal.aborted) return false
      if (client.active()) return true
      setCheck('expired')
      return false
    }

    const load = this.verificationLoader({ selection, current, standings, setCheck }, controller)
    const posting = load(false)
    const opening = posting ? client.course(card, signal).then(level => ({ level, board: null })) : client.opening(card, signal)
    function showBoard(board: ArcadeBoard | null) {
      if (posting) return
      if (board) standings.show(board)
      else standings.showStatus('Leaderboard unavailable.')
    }
    void opening.then(({ level, board }) => {
      if (!current()) return
      if (selection.result) {
        feedback.textContent = summary(level.rules, selection.result)
        feedback.dataset.tone = selection.result.outcome ?? ''
      }
      challenge.show(level)
      ready = level
      play.disabled = checking
      showBoard(board)
    }, () => {
      if (!current()) return
      challenge.help.textContent = 'Course unavailable. Reopen Arcade for the latest courses.'
      showBoard(null)
    })
    return mounted
  }

  private verificationLoader({ selection, current, standings, setCheck }: {
    selection: Selection; current: () => boolean
    standings: ReturnType<typeof arcadeStandings>; setCheck: (status: CheckState) => void
  }, controller: Controller) {
    const { client } = this
    async function observe(verification: Promise<ArcadeBoard>) {
      let board: ArcadeBoard
      try {
        board = await verification
      } catch (error) {
        if (!current()) return
        console.warn('Arcade verification failed.', error)
        setCheck('failed')
        return
      }
      if (!current()) return
      setCheck('verified')
      standings.show(board)
    }
    return (again: boolean) => {
      if (!current()) return false
      const verification = verifyArcadeScore(selection, client, again, () => {
        if (client.active()) controller.dispatch({ type: 'refresh-cloud-gameplay' })
      })
      if (!verification) return false
      setCheck('verifying')
      void observe(verification)
      return true
    }
  }
}
