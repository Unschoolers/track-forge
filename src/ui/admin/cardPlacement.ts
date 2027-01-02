import { adminDialogs } from './adminDialog'
import { type CardFraming, DEFAULT_CARD_FRAMING, normalizeCardFraming, sameFraming } from '@/domain/contentStudio/cardFraming'
import { sameBackground, type CardBackground } from '@/domain/contentStudio/cardBackground'
import { applyCardBackground, positionDriver } from '@/ui/components/cardScene'
import { attachCardGestures } from '@/ui/components/placementGestures'
import { createUiSurface, element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createBackgroundPicker, type ListBackgrounds } from './backgroundPicker'
import './cardPlacement.css'

export interface CardPlacementValue {
  framing: CardFraming
  background?: CardBackground
  inheritedBackground?: CardBackground
}

const STEP = .05
const PAN_STEP = .015
const PERCENT = 100

function sameValue(left: CardPlacementValue, right: CardPlacementValue): boolean {
  return sameFraming(left.framing, right.framing) && sameBackground(left.background, right.background)
}

function controls(preview: (value: CardFraming) => void, read: () => CardFraming, stage: HTMLElement) {
  const zoom = (delta: number) => preview({ ...read(), scale: read().scale + delta })
  const group = createUiSurface('div', 'framing-tools', 'dense')
  const smaller = createMenuAction('−', 'frame-out', () => zoom(-STEP))
  const larger = createMenuAction('+', 'frame-in', () => zoom(STEP))
  smaller.setAttribute('aria-label', 'Zoom out')
  larger.setAttribute('aria-label', 'Zoom in')
  const percentage = element('output')
  group.append(smaller, percentage, larger, createMenuAction('Reset', 'frame-reset', () => preview(DEFAULT_CARD_FRAMING)))
  const moves: Record<string, readonly [number, number]> = {
    ArrowLeft: [-PAN_STEP, 0], ArrowRight: [PAN_STEP, 0], ArrowUp: [0, -PAN_STEP], ArrowDown: [0, PAN_STEP],
  }
  stage.addEventListener('keydown', event => {
    const move = moves[event.key]
    const draft = read()
    if (move) preview({ ...draft, x: draft.x + move[0], y: draft.y + move[1] })
    else if (event.key === '+' || event.key === '=') zoom(STEP)
    else if (event.key === '-') zoom(-STEP)
    else return
    event.preventDefault()
  })
  return { group, percentage }
}

interface PlacementOptions {
  stage: HTMLElement
  scene: HTMLElement
  artwork: HTMLElement
  load: () => Promise<CardPlacementValue>
  save: (value: CardPlacementValue) => Promise<void>
  back: () => void
  listBackgrounds?: ListBackgrounds
  title?: string
  subtitle?: string
  backgroundOnly?: boolean
  saveLabel?: string
  confirmSave?: boolean
  inheritLabel?: string
  successMessage?: string
}

interface PlacementState {
  saved: CardPlacementValue | undefined
  draft: CardPlacementValue
  busy: boolean
}

function isDirty(state: PlacementState): boolean {
  return Boolean(state.saved && !sameValue(state.saved, state.draft))
}

function placementView(options: PlacementOptions, state: PlacementState, actions: {
  preview: (framing: CardFraming) => void
  select: (background: CardBackground | undefined) => void
  cancel: () => void
  save: () => void
  reload: () => void
}) {
  const { stage, scene, artwork } = options
  const frame = createModalFrame(options.title ?? 'Place driver', options.subtitle ?? '', actions.cancel, 'season-framing card-placement')
  const status = statusText('framing-status')
  const { group, percentage } = controls(actions.preview, () => state.draft.framing, stage)
  const picker = options.listBackgrounds ? createBackgroundPicker({
    list: options.listBackgrounds,
    ...(options.backgroundOnly ? {} : { inherit: options.inheritLabel ?? 'Use season default' }),
    select: actions.select,
  }) : undefined
  const publish = createMenuAction(options.saveLabel ?? 'Publish for everyone', 'frame-publish', actions.save, 'primary')
  const reload = createMenuAction('Reload', 'frame-reload', actions.reload)
  const dismiss = createMenuAction('Cancel', 'frame-cancel', actions.cancel)
  const panel = createUiSurface('div', 'framing-panel', 'dense')
  if (!options.backgroundOnly) panel.append(element('p', 'framing-hint', 'Drag to move · Pinch to zoom'), group)
  if (picker) panel.append(picker.element)
  panel.append(status, reload)
  frame.body.append(artwork, panel)
  frame.footer.append(dismiss, publish)
  function render(message: string, failed = false) {
    const { draft, saved, busy } = state
    positionDriver(scene, draft.framing)
    applyCardBackground(scene, draft.background ?? draft.inheritedBackground)
    percentage.textContent = `${Math.round(draft.framing.scale * PERCENT)}%`
    picker?.set(draft.background)
    status.textContent = message
    reload.hidden = !failed
    group.inert = stage.inert = busy || !saved
    if (picker) picker.element.inert = busy || !saved
    publish.disabled = busy || !isDirty(state)
    dismiss.disabled = Boolean(busy && saved)
    dismiss.textContent = saved && !isDirty(state) ? 'Done' : 'Cancel'
  }
  return { element: frame.overlay, render }
}

/** Edit a rendered card without coupling the UI to its publication source. */
export function createCardPlacementEditor(options: PlacementOptions) {
  const { stage, load: read, save: write, back } = options
  stage.dataset.editing = 'true'
  if (!options.backgroundOnly) {
    stage.tabIndex = 0
    stage.setAttribute('aria-label', 'Drag or use the arrow keys to move the driver. Pinch or use plus and minus to zoom.')
  }
  const state: PlacementState = { saved: undefined, draft: { framing: DEFAULT_CARD_FRAMING }, busy: false }
  const view = placementView(options, state, { preview, select, cancel, save: () => { void save() }, reload: () => { void load() } })
  const dispose = options.backgroundOnly ? () => {} : attachCardGestures(stage, () => state.draft.framing, preview, () => !state.busy && Boolean(state.saved))

  async function cancel() {
    if (state.busy && state.saved) return
    if (!isDirty(state) || await adminDialogs.confirm('Discard the unpublished placement?', 'Discard changes')) {
      dispose()
      back()
    }
  }
  const draftOnly = options.confirmSave === false
  const savedMessage = draftOnly ? 'Racer draft' : 'Published placement'
  function changed() {
    view.render(isDirty(state) ? 'Unpublished changes' : savedMessage)
  }
  function preview(framing: CardFraming) {
    if (state.busy || !state.saved || options.backgroundOnly) return
    state.draft = { ...state.draft, framing: normalizeCardFraming(framing) }
    changed()
  }
  function select(background: CardBackground | undefined) {
    if (state.busy || !state.saved) return
    const { framing, inheritedBackground } = state.draft
    state.draft = { framing, ...(inheritedBackground === undefined ? {} : { inheritedBackground }),
      ...(background === undefined ? {} : { background }) }
    changed()
  }
  async function load() {
    if (state.busy || (isDirty(state) && !await adminDialogs.confirm('Reload the published placement and discard your changes?', 'Reload placement'))) return
    state.busy = true
    view.render('Loading placement…')
    try {
      state.saved = await read()
      state.draft = state.saved
      state.busy = false
      view.render(savedMessage)
    } catch (error) {
      state.busy = false
      view.render(error instanceof Error ? error.message : 'Failed to load placement.', true)
    }
  }
  async function save() {
    if (!state.saved || state.busy || !isDirty(state)) return
    const prompt = options.backgroundOnly
      ? 'Publish this season background for all players? Cards with their own backgrounds will keep them.'
      : 'Publish this card placement for all players?'
    if (!draftOnly && !await adminDialogs.confirm(prompt, 'Publish changes')) return
    state.busy = true
    view.render(draftOnly ? 'Saving…' : 'Publishing…')
    try {
      await write(state.draft)
      state.saved = state.draft
      state.busy = false
      view.render(options.successMessage ?? 'Published for all players.')
    } catch (error) {
      state.busy = false
      view.render(error instanceof Error ? error.message : 'Publication failed. Try again.', true)
    }
  }
  void load()
  return { element: view.element, cancel }
}
