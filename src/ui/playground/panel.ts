import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { SavedPlayground } from '@/application/ports/playgroundStore'
import type { PlaygroundStore } from '@/application/ports/playgroundStore'
import { IndexedDbPlaygroundStore } from '@/infrastructure/storage/indexedDbPlaygroundStore'
import { showLevelLibrary } from './library'
import { PlaygroundWorkshop, type ObjectiveDraft } from '@/application/playground/workshop'
import { preparePlayground } from '@/application/playground/prepare'
import type { Track } from '@/domain/model'
import type { PlaygroundProgress, PlaygroundRules } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { button, element } from '@/ui/dom'
import { createModalFrame, setModalTitle } from '@/ui/modals/modalFrame'
import { GAMES, summary } from './catalog'
import { gameChoices, fuseControls, levelChooser, mapButton } from './controls'
import { createPlaygroundHeader } from './hud'
import { objectiveMap } from './map'
import './playground.css'

interface PanelContext {
  controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>
  geometry: TrackGeometryService
  result?: PlaygroundProgress | undefined
  draft: ObjectiveDraft
  play: HTMLButtonElement
  playLabel: HTMLElement
}

function levelEditor(context: PanelContext) {
  const { draft, result, controller, geometry, play } = context
  const { track, rules } = draft.level
  const compiled = geometry.get(track)
  const map = objectiveMap(draft.level, compiled.path, compiled.start.position, (point, radius) => {
    if (rules.kind === 'time-bomb') return
    refresh(draft.place(point, radius))
  })
  const content = element('div', 'play-content')
  const detail = element('div', 'play-detail')
  const readout = element('strong', 'play-readout')
  readout.setAttribute('role', 'status')
  const tools = element('div', 'play-tools')
  const undo = mapButton('undo', 'Undo objective edit', () => { draft.history(false); refresh() })
  const redo = mapButton('redo', 'Redo objective edit', () => { draft.history(true); refresh() })
  const clear = mapButton('clear', 'Clear coins', () => change({ kind: 'coin-rush', coins: [] }))
  const controls = element('div', 'play-settings')
  const feedback = element('p', 'play-feedback')
  feedback.setAttribute('role', 'status')
  tools.append(readout, undo, redo)
  if (rules.kind === 'coin-rush') tools.append(clear)
  tools.append(mapButton('fit', 'Fit map', map.reset))
  const instructions = element('div', 'play-instructions')
  instructions.append(feedback, element('p', 'play-help', GAMES[rules.kind].help), controls)
  detail.append(tools, instructions)
  content.append(map.stage, detail)
  refresh(undefined, result)
  return { content, dispose: map.dispose }

  function change(next: PlaygroundRules) {
    draft.change(next)
    refresh()
  }

  function refresh(message?: string, score?: PlaygroundProgress) {
    const current = draft.level.rules
    undo.disabled = !draft.canUndo
    redo.disabled = !draft.canRedo
    clear.disabled = current.kind !== 'coin-rush' || !current.coins.length
    readout.textContent = current.kind === 'coin-rush' ? `${current.coins.length} coins` : 'Objectives'
    if (current.kind === 'time-bomb') controls.replaceChildren(fuseControls(current, change))
    map.draw(current)
    const prepared = preparePlayground(draft.level, controller.snapshot().preferences, geometry)
    const error = 'error' in prepared ? prepared.error : undefined
    play.disabled = Boolean(error)
    context.playLabel.textContent = score ? 'Play again' : 'Play'
    feedback.dataset.tone = score?.outcome ?? (error ? 'error' : '')
    feedback.textContent = message ?? (score ? summary(current, score) : error ?? '')
    feedback.hidden = !feedback.textContent
  }
}

export class PlaygroundPanel {
  private readonly workshop = new PlaygroundWorkshop()
  readonly header = createPlaygroundHeader

  constructor(private readonly store: PlaygroundStore = new IndexedDbPlaygroundStore()) {}

  show(track: Track, result: PlaygroundProgress | undefined, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>, geometry: TrackGeometryService, cloud?: CloudProgressPort) {
    const { workshop, store } = this
    const close = () => controller.dispatch({ type: 'close-overlay' })
    const frame = createModalFrame('Playground', '', close, 'editor-menu-modal playground-modal', 'dismiss')
    let disposeView: (() => void) | undefined
    let draft = workshop.open(track, geometry)
    const playLabel = element('span')
    const play = button('', 'play-start', () => {
      controller.dispatch({ type: 'test-drive-editor', playground: draft.level })
    }, 'button button-primary')
    play.append(playLabel)
    const levelsButton = button('My levels', 'play-library', library)
    const edit = button('Edit track', 'play-editor', close)
    const stage = async (item: SavedPlayground) => {
      const api = await cloud?.arcade?.()
      if (!api || !controller.snapshot().playgroundAuthor) throw new Error('Administrator access required.')
      await api.stage(item)
    }
    function library() {
      disposeView?.()
      disposeView = showLevelLibrary(frame, {
        store, ...(cloud?.arcade ? { stage } : {}), level: draft.level, playable: !play.disabled,
        back: () => display(),
        open: saved => { workshop.select(saved); display() },
        removed: id => { if (workshop.saved?.id === id) workshop.clearSaved() },
      })
    }
    function display(score?: PlaygroundProgress) {
      disposeView?.()
      setModalTitle(frame, 'Playground')
      frame.footer.replaceChildren(edit, levelsButton, play)
      draft = workshop.open(track, geometry)
      const games = gameChoices(workshop.kind, id => {
        if (workshop.kind === id) return
        workshop.kind = id
        display()
      })
      const levels = levelChooser(workshop, track.name, source => { workshop.source = source; display() })
      const editor = levelEditor({ controller, geometry, result: score, draft, play, playLabel })
      disposeView = editor.dispose
      frame.header.querySelector('.play-source')?.remove()
      frame.header.lastElementChild?.before(levels)
      frame.body.replaceChildren(games, editor.content)
    }
    display(result)
    return { element: frame.overlay, dispose: () => disposeView?.() }
  }
}
