import { outfitCar } from '@/domain/progression/outfits'
import { createGarageReactionPanel } from '@/ui/components/garageReactionPanel'
import type { ReactionGarageActions } from '@/ui/components/reactionGarageActions'
import { seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { awardOutfit, type RacerCardAward } from '@/domain/progression/racerCards'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET,
  PLAYER_STAT_MIN, PLAYER_STAT_MAX, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { BUNDLED_SKIN_IDS, VINTAGE_SKIN_ID, MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, vehicleSkinDefinition, VEHICLE_SKIN_SLOTS, equippedVehicleSkin, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { isStudioSkinId } from '@/domain/progression/vehicleSkinId'
import { bindVehicleSkin, needsStudioArt } from '@/ui/components/vehicleSkinPreview'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import { getVehicleBodyBitmap, vehicleBitmapUrl, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { getCarPaint, resolvePaintNeon, PAINT_COLORS, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { questFeaturedPaintCar, type QuestSnapshot } from '@/application/progression/questService'
import { equippedAvatar } from '@/domain/progression/outfits'
import { createRewardHistory } from '@/ui/components/rewardHistory'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createGaragePaintPanel } from '@/ui/components/garagePaintPanel'
import { element, button, createUiSurface } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { emitMenuSound, skipMenuClick } from '@/ui/menuSound'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createGarageCardViewer, type GarageCardViewer } from './garageCardViewer'
import { renderGarageRacerCollection } from './garageRacerCollection'
import { createGarageTuningPanel } from './garageTuningPanel'

type GarageTab = 'performance' | 'paint' | 'collection' | 'outfits' | 'history' | 'reactions'
const refreshers = new WeakMap<HTMLElement, (snapshot: QuestSnapshot | undefined, notice: string | null) => void>()

export function refreshGarageModal(modal: HTMLElement, snapshot: QuestSnapshot | undefined, notice: string | null): boolean {
  const refresh = refreshers.get(modal)
  if (!refresh) return false
  refresh(snapshot, notice)
  return true
}

type GarageMode = boolean | 'pause' | 'weekly-cup'

function garageModePresentation(mode: GarageMode, car: CarId) {
  const weeklyPreparation = mode === 'weekly-cup'
  const tuneOnly = mode === true || weeklyPreparation
  const pauseRetry = mode === 'pause'
  const saveOnStart = pauseRetry || weeklyPreparation
  return {
    weeklyPreparation, tuneOnly, saveOnStart,
    title: weeklyPreparation ? `Tune ${CAR_SPECS[car].name} Car` : tuneOnly ? 'Tune car' : 'Garage',
    subtitle: weeklyPreparation ? 'Weekly Cup preparation' : '',
    startLabel: weeklyPreparation ? 'Start Weekly Cup' : pauseRetry ? 'Retry' : 'Race again',
    startAction: weeklyPreparation ? 'start-weekly-cup' : 'garage-race-again',
    saveStyle: saveOnStart ? 'secondary' as const : 'primary' as const,
    startStyle: saveOnStart ? 'primary' as const : 'secondary' as const,
  }
}

type GarageSkin = { id: VehicleSkinId; label: string }
type GarageActions = {
  previewCatalog?: (signal: AbortSignal) => Promise<readonly GarageSkin[]>
  testDrive?: (car: CarId, skin: VehicleSkinId, signal: AbortSignal) => void | Promise<void>
  close: () => void; save: (builds: PlayerBuilds, car: CarId) => boolean | undefined; raceAgain?: () => void; paint?: (car: CarId, paint: PaintChoice) => void; convert?: (car: CarId, color: PaintColor) => void; outfit?: (car: CarId, outfitId: string, revealWeek?: number) => void; revealCard?: (week: number) => void; history?: (before?: number, signal?: AbortSignal) => Promise<PaintHistoryPage>; progressionHistory?: (signal?: AbortSignal) => Promise<ProgressionHistory>; historyRevision?: () => number | undefined; registerCleanup?: (cleanup: () => void) => void; neon?: (color: PaintColor | undefined) => boolean; reactions?: ReactionGarageActions }
type GarageFrame = ReturnType<typeof createModalFrame>
type GarageModeView = ReturnType<typeof garageModePresentation>

interface GarageState {
  paintSnapshot: QuestSnapshot | undefined
  neonColor: PaintColor | undefined
  activeTab: GarageTab
  history: ReturnType<typeof createRewardHistory> | undefined
  historyRevision: number | undefined
  historyReturn: 'paint' | 'collection' | 'outfits'
  saved: PlayerBuilds
  draft: Record<CarId, PlayerBuilds[CarId]>
  selected: CarId
  preview?: GarageSkin | undefined
  catalog?: readonly GarageSkin[] | 'loading' | 'failed' | undefined
  lifetime: AbortController
  driving?: AbortController | undefined
  driveError?: boolean
  artKey: string
  retrySaveRequired: boolean
  reactionPanel: ReturnType<typeof createGarageReactionPanel> | undefined
  cardViewer: GarageCardViewer | undefined
}

interface GarageContext {
  state: GarageState
  frame: GarageFrame
  mode: GarageModeView
  rematch: GarageMode
  actions: GarageActions
  view: ReturnType<typeof createGarageView>
  footer: ReturnType<typeof createGarageFooter>
  changed: (car: CarId) => boolean
  remaining: (car: CarId) => number
  update: () => void
  clearHistory: () => void
  setTab: (tab: GarageTab) => void
}

export function createGarageModal(initial: PlayerBuilds | undefined, initialCar: CarId,
  actions: GarageActions,
  { notice = null, initialPaint, showCards = false, initialNeon, rematch = false, multiplayer = false }: {
    notice?: (string | null) | undefined
    initialPaint?: QuestSnapshot | undefined
    showCards?: boolean | undefined
    initialNeon?: PaintColor | undefined
    rematch?: GarageMode | undefined
    multiplayer?: boolean | undefined
  } = {}): HTMLElement {
  const mode = garageModePresentation(rematch, initialCar)
  const subtitle = multiplayer ? 'Multiplayer uses stock performance. Saved tuning applies to solo races.' : mode.subtitle
  const frame = createModalFrame(mode.title, subtitle, () => requestGarageBack(context), 'garage-modal', 'screen')
  const saved = createPlayerBuilds(initial ?? DEFAULT_PLAYER_BUILDS)
  const state: GarageState = {
    paintSnapshot: initialPaint, neonColor: initialNeon, activeTab: multiplayer ? 'paint' : showCards && !mode.tuneOnly ? 'outfits' : 'performance',
    history: undefined, historyRevision: actions.historyRevision?.(), historyReturn: 'collection', saved, draft: { ...saved }, selected: initialCar,
    lifetime: new AbortController(), artKey: '', retrySaveRequired: false, reactionPanel: undefined, cardViewer: undefined,
  }
  const clearHistory = () => { state.history?.dispose(); state.history = undefined }
  actions.registerCleanup?.(() => { disposeSkinPreview(state); clearHistory() })
  const changed = (car: CarId) => PLAYER_ATTRIBUTES.some(attribute => state.draft[car][attribute] !== state.saved[car][attribute])
  const remaining = (car: CarId) => PLAYER_STAT_BUDGET - PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + state.draft[car][attribute], 0)
  const update = () => updateGarage(context)
  const setTab = (tab: GarageTab) => setGarageTab(context, tab)
  const view = createGarageView(frame, state, actions, { initialCar, tuneOnly: mode.tuneOnly, notice, showRacers: showCards }, {
    openHistory: () => openGarageHistory(context, 'paint'),
    selectCar: car => { clearPreview(state); state.selected = car; update() },
    tune: (attribute, delta) => {
      const { draft, selected } = state
      const next = draft[selected][attribute] + delta
      if (next < PLAYER_STAT_MIN || next > PLAYER_STAT_MAX || (delta > 0 && remaining(selected) === 0)) return
      draft[selected] = { ...draft[selected], [attribute]: next }
      update()
    },
    setTab,
  })
  const footer = createGarageFooter(frame, state, mode, actions, {
    update, changed, saveDraft: () => saveGarageDraft(context), cancelBack: () => cancelGarageBack(context),
  })
  const context: GarageContext = { state, frame, mode, rematch, actions, view, footer, changed, remaining, update, clearHistory, setTab }
  refreshers.set(frame.overlay, (snapshot, nextNotice) => refreshGarage(context, snapshot, nextNotice))
  update()
  return frame.overlay
}

function createGarageCarTabs(initialCar: CarId, tuneOnly: boolean, selectCar: (car: CarId) => void) {
  const tabs = element('nav', 'garage-car-tabs')
  tabs.setAttribute('aria-label', 'Choose a garage car')
  const choices = new Map<CarId, HTMLButtonElement>()
  const choiceStates = new Map<CarId, HTMLElement>()
  for (const car of CAR_IDS) {
    if (tuneOnly && car !== initialCar) continue
    const choice = button(CAR_SPECS[car].name, `garage-car-${car}`, () => selectCar(car), 'garage-car-choice')
    choice.style.setProperty('--car-color', CAR_SPECS[car].color)
    const image = element('img')
    image.src = vehicleBitmapUrl(car)
    image.alt = ''
    image.draggable = false
    const indicator = element('span', 'garage-car-state')
    choice.prepend(image)
    choice.append(indicator)
    choiceStates.set(car, indicator)
    choices.set(car, choice)
    tabs.append(choice)
  }
  return { tabs, choices, choiceStates }
}

function createGarageView(frame: GarageFrame, state: GarageState, actions: GarageActions,
  { initialCar, tuneOnly, notice, showRacers }: { initialCar: CarId; tuneOnly: boolean; notice: string | null; showRacers: boolean }, callbacks: {
    openHistory: () => void
    selectCar: (car: CarId) => void
    tune: Parameters<typeof createGarageTuningPanel>[0]
    setTab: (tab: GarageTab) => void
  }) {
  const { tabs, choices, choiceStates } = createGarageCarTabs(initialCar, tuneOnly, callbacks.selectCar)
  const hero = createUiSurface('section', 'garage-hero', 'artwork')
  const art = element('div', 'garage-art-slot')
  const title = element('h3', 'garage-car-name')
  const cycle = (delta: number) => {
    const index = (CAR_IDS.indexOf(state.selected) + delta + CAR_IDS.length) % CAR_IDS.length
    const next = CAR_IDS[index]
    if (next) callbacks.selectCar(next)
  }
  const previous = createMenuAction('‹', 'garage-previous', () => cycle(-1))
  const next = createMenuAction('›', 'garage-next', () => cycle(1))
  previous.setAttribute('aria-label', 'Previous car')
  next.setAttribute('aria-label', 'Next car')
  title.setAttribute('aria-live', 'polite')
  hero.append(previous, title, next, art)
  const tuning = createGarageTuningPanel(callbacks.tune)
  const panel = tuning.element
  const modeTabs = element('nav', 'garage-mode-tabs')
  modeTabs.setAttribute('aria-label', 'Garage customization')
  const performanceTab = createMenuAction('Tune', 'garage-performance-tab', () => callbacks.setTab('performance'))
  const paintTab = createMenuAction('Appearance', 'garage-paint-tab', () => callbacks.setTab('paint'))
  const collectionTab = createMenuAction('My paints', 'garage-collection-tab', () => callbacks.setTab('collection'))
  collectionTab.disabled = !state.paintSnapshot
  const outfitTab = createMenuAction('Racers', 'garage-outfit-tab', () => callbacks.setTab('outfits'))
  outfitTab.hidden = !showRacers
  const reactionTab = createMenuAction('Reactions', 'garage-reactions-tab', () => callbacks.setTab('reactions'))
  reactionTab.hidden = !actions.reactions
  modeTabs.append(performanceTab, paintTab, outfitTab)
  if (actions.reactions) { modeTabs.append(reactionTab); modeTabs.classList.add('garage-mode-tabs--reactions') }
  const reactionSection = element('div', 'garage-reaction-section')
  reactionSection.hidden = true
  const tools = element('nav', 'garage-appearance-tools')
  tools.setAttribute('aria-label', 'Paint inventory and history')
  collectionTab.setAttribute('aria-label', 'My paints')
  collectionTab.replaceChildren(createSprayCanIcon())
  const historyButton = createMenuAction('', 'garage-appearance-history', () => callbacks.openHistory())
  historyButton.setAttribute('aria-label', 'Reward history')
  historyButton.append(createRaceIcon('completed', 'garage-history-icon'))
  tools.append(collectionTab, historyButton)
  frame.header.append(tools, modeTabs)
  const collectionPanel = createUiSurface('section', 'garage-collection-panel', 'dense')
  const paintPanel = createUiSurface('section', 'garage-paint-panel')
  paintPanel.setAttribute('aria-label', 'Car paint')
  const paintContent = element('div')
  paintPanel.append(paintContent)
  const outfitPanel = createUiSurface('section', 'garage-racer-collection', 'artwork')
  outfitPanel.setAttribute('aria-label', 'Racer outfits')
  outfitPanel.hidden = true
  const layout = element('div', 'garage-layout')
  layout.append(hero, panel, paintPanel, outfitPanel)
  const error = element('p', 'garage-error', notice ?? '')
  error.hidden = !notice
  error.setAttribute('role', 'alert')
  // Layout only: existing selectors and active content panels own their glass.
  const workspace = createUiSurface('div', 'garage-workspace', 'dense')
  workspace.append(tabs, layout)
  frame.body.append(error, workspace, collectionPanel, reactionSection)
  return { tools, historyButton, tabs, choices, choiceStates, hero, art, title, tuning, panel, modeTabs, performanceTab, paintTab,
    collectionTab, outfitTab, reactionTab, reactionSection, collectionPanel, paintPanel, paintContent, outfitPanel, layout, error, workspace }
}

function createGarageFooter(frame: GarageFrame, state: GarageState, mode: GarageModeView, actions: GarageActions, callbacks: {
  update: () => void; saveDraft: () => boolean; changed: (car: CarId) => boolean; cancelBack: () => void
}) {
  const { startLabel, startAction, saveStyle, startStyle, saveOnStart } = mode
  const { update, saveDraft, changed, cancelBack } = callbacks
  const reset = createMenuAction('Reset build', 'garage-reset', () => { clearPreview(state); state.draft[state.selected] = DEFAULT_PLAYER_BUILDS[state.selected]; update() })
  reset.setAttribute('aria-label', 'Reset selected car')
  const status = element('p', 'garage-save-status')
  status.setAttribute('role', 'status')
  const save = createMenuAction('Save', 'garage-save', () => { saveDraft() }, saveStyle)
  skipMenuClick(save)
  const raceAgain = createMenuAction(startLabel, startAction, () => {
    const needsSave = CAR_IDS.some(changed) || state.retrySaveRequired
    if (needsSave && saveOnStart) skipMenuClick(raceAgain)
    else delete raceAgain.dataset.skipMenuClick
    if (needsSave && (!saveOnStart || !saveDraft())) return
    actions.raceAgain?.()
  }, startStyle)
  const confirmation = createUiSurface('section', 'garage-leave-confirmation')
  confirmation.hidden = true
  const keep = createMenuAction('Keep editing', 'garage-keep-editing', cancelBack)
  const saveAndLeave = createMenuAction('Save and leave', 'garage-save-leave', () => { if (saveDraft()) actions.close() }, 'primary')
  skipMenuClick(saveAndLeave)
  confirmation.append(element('h3', undefined, 'Unsaved tuning changes'),
    element('p', 'modal-subtitle', 'Save your changes or discard them before leaving.'),
    keep,
    createMenuAction('Discard changes', 'garage-discard', actions.close),
    saveAndLeave)
  frame.body.prepend(confirmation)
  frame.footer.append(status, reset, save, raceAgain)

  return { reset, status, save, raceAgain, confirmation, keep }
}

function saveGarageDraft(context: GarageContext): boolean {
  const { state, actions, mode, update } = context
  const builds = createPlayerBuilds(state.draft)
  if (actions.save(builds, state.selected) === false) {
    state.retrySaveRequired = mode.saveOnStart
    return false
  }
  state.retrySaveRequired = false
  state.saved = builds
  emitMenuSound(context.frame.overlay, 'garage-lock')
  update()
  return true
}


function cancelGarageBack(context: GarageContext): void {
  const { frame, update, footer: { confirmation } } = context
  confirmation.hidden = true
  update()
  frame.header.querySelector<HTMLButtonElement>('.modal-back')?.focus()
}


function requestGarageBack(context: GarageContext): void {
  const { state, actions, changed, update, setTab, footer: { confirmation, keep } } = context
  if (state.cardViewer) { state.cardViewer.dismiss(); return }
  if (!confirmation.hidden) { cancelGarageBack(context); return }
  if (state.activeTab === 'history') { setTab(state.historyReturn); return }
  if (state.activeTab === 'collection') { setTab('paint'); return }
  clearPreview(state)
  if (!CAR_IDS.some(changed)) { disposeSkinPreview(state); actions.close(); return }
  confirmation.hidden = false
  update()
  keep.focus()
}


function setGarageTab(context: GarageContext, tab: GarageTab): void {
  const { mode, state, clearHistory, update } = context
  if (mode.tuneOnly && tab !== 'performance') return
  if (tab !== 'paint') clearPreview(state)
  if (tab !== 'history') clearHistory()
  state.activeTab = tab
  update()
}
function openGarageHistory(context: GarageContext, from: GarageState['historyReturn']): void {
  context.state.historyReturn = from
  context.setTab('history')
}

function garageGlow(state: GarageState): PaintColor | undefined {
  const paint = getCarPaint(state.paintSnapshot?.ledger.paintGarage, state.selected).equipped
  return resolvePaintNeon(state.selected, paint, state.neonColor)
}

function appendGarageNeonChoices(context: GarageContext): void {
  const { state, actions, view: { paintContent }, footer: { status } } = context
  const glow = garageGlow(state)
  const { art } = context.view
  if (glow) art.style.setProperty('--underglow', PAINT_COLORS[glow].swatch)
  else art.style.removeProperty('--underglow')
  if (actions.neon) {
    const heading = element('strong', 'garage-neon-heading', 'Neon color')
    const locked = 'Equip Rare or Super rare paint'
    const selected = state.neonColor ? PAINT_COLORS[state.neonColor].label : 'Auto'
    const hint = element('p', 'garage-neon-hint', glow ? selected : locked)
    const grid = element('div', 'garage-neon-grid')
    grid.setAttribute('role', 'group')
    grid.setAttribute('aria-label', 'Neon color')
    const colors: readonly (PaintColor | undefined)[] = [undefined, 'lime', 'cyan', 'blue', 'violet', 'magenta', 'red', 'orange', 'yellow', 'green', 'white']
    for (const color of colors) {
      const name = color ? PAINT_COLORS[color].label : 'Auto'
      const choice = createMenuAction(name, `garage-neon-${color ?? 'auto'}`, () => {
        if (color === state.neonColor || !actions.neon?.(color)) return
        emitMenuSound(context.frame.overlay, 'garage-lock')
        state.neonColor = color
        updateGaragePaintPanel(context)
        status.textContent = 'Neon saved'
      })
      skipMenuClick(choice)
      choice.setAttribute('aria-label', `${name} neon`)
      choice.disabled = !glow
      choice.classList.add('garage-neon-choice')
      choice.setAttribute('aria-pressed', String(color === state.neonColor))
      choice.style.setProperty('--neon-color', color ? PAINT_COLORS[color].swatch : '#d3e3f1')
      grid.append(choice)
    }
    const neon = createUiSurface('section', 'garage-neon-section', 'dense')
    neon.append(heading, hint, grid)
    paintContent.append(neon)
  }
}


function clearPreview(state: GarageState) {
  state.driving?.abort()
  state.driving = undefined
  state.driveError = false
  state.preview = undefined
}

function disposeSkinPreview(state: GarageState): void {
  clearPreview(state)
  state.artKey = ''
  state.lifetime.abort()
}

async function loadSkinCatalog({ state, actions, update }: GarageContext): Promise<void> {
  if (!actions.previewCatalog || state.catalog || state.lifetime.signal.aborted) return
  state.catalog = 'loading'
  try {
    const catalog = await actions.previewCatalog(state.lifetime.signal)
    if (!state.lifetime.signal.aborted) state.catalog = catalog
  } catch {
    if (!state.lifetime.signal.aborted) state.catalog = 'failed'
  }
  if (!state.lifetime.signal.aborted && state.activeTab === 'paint') update()
}

function ownsSkin(snapshot: QuestSnapshot | undefined, id: VehicleSkinId): boolean {
  return Boolean(isStudioSkinId(id) ? snapshot?.studioSkins?.[id] : snapshot?.[VEHICLE_SKIN_SLOTS[id].field])
}

function garageSkins({ state, actions }: GarageContext, snapshot: QuestSnapshot | undefined): GarageSkin[] {
  const choices = new Map<VehicleSkinId, GarageSkin>()
  for (const id of [...BUNDLED_SKIN_IDS, ...Object.keys(snapshot?.studioSkins ?? {}).filter(isStudioSkinId)]) {
    const { car, label } = vehicleSkinDefinition(id)
    if (car !== state.selected) continue
    if (ownsSkin(snapshot, id) || actions.previewCatalog) choices.set(id, { id, label })
  }
  if (Array.isArray(state.catalog)) {
    for (const item of state.catalog) {
      if (isStudioSkinId(item.id) && vehicleSkinDefinition(item.id).car === state.selected) choices.set(item.id, item)
    }
  }
  return [...choices.values()]
}

function appendGarageVehicleSkin(context: GarageContext): void {
  const { state, view: { paintContent } } = context
  const snapshot = state.paintSnapshot
  void loadSkinCatalog(context)
  const skins = garageSkins(context, snapshot)
  if (!skins.length && typeof state.catalog !== 'string') return
  const section = element('div', 'garage-skin-section')
  const heading = element('div', 'garage-paint-heading')
  heading.append(element('strong', undefined, 'Legendary skins'))
  const grid = element('div', 'garage-skin-grid')
  for (const item of skins) grid.append(garageSkinChoice(context, item, ownsSkin(snapshot, item.id)))
  section.append(heading, grid)
  appendPreviewStatus(context, section, heading)
  paintContent.prepend(section)
}

function appendPreviewStatus(context: GarageContext, section: HTMLElement, heading: HTMLElement): void {
  const { state, actions } = context
  const { preview, selected, catalog } = state
  if (catalog === 'loading') section.append(element('span', 'garage-skin-state', 'Loading previews…'))
  if (catalog === 'failed') {
    const retry = createMenuAction('Previews unavailable · Retry', 'garage-retry-previews', () => {
      state.catalog = undefined
      context.update()
    })
    section.append(retry)
  }
  if (!preview || !actions.testDrive) return
  if (state.driveError && context.view.error.hidden) {
    const warning = element('span', 'garage-skin-state', 'Test drive unavailable. Try again.')
    warning.setAttribute('role', 'alert')
    section.append(warning)
  }
  const drive = createMenuAction(state.driving ? 'Loading…' : 'Test Drive', 'garage-test-drive',
    () => { void startTestDrive(context, preview, selected) }, 'primary')
  drive.disabled = Boolean(state.driving)
  heading.append(drive)
}

async function startTestDrive({ actions, state, update }: GarageContext, preview: GarageSkin, selected: CarId) {
  if (!actions.testDrive || state.driving || state.lifetime.signal.aborted || state.preview !== preview || state.selected !== selected) return
  const drive = new AbortController()
  state.driving = drive
  state.driveError = false
  update()
  try {
    await actions.testDrive(selected, preview.id, drive.signal)
  } catch {
    if (!drive.signal.aborted) state.driveError = true
  } finally {
    if (!drive.signal.aborted) {
      state.driving = undefined
      update()
    }
  }
}

function selectGarageSkin(context: GarageContext, item: GarageSkin, owned: boolean) {
  const { state, actions } = context
  const car = state.selected
  if (state.lifetime.signal.aborted || vehicleSkinDefinition(item.id).car !== car) return
  const selected = state.preview?.id === item.id
  clearPreview(state)
  if (owned) {
    const equipped = equippedVehicleSkin(state.paintSnapshot, car) === item.id
    actions.outfit?.(car, equipped ? `${car}:stock-vehicle` : item.id)
  } else {
    if (!selected) state.preview = item
    context.update()
  }
}

function garageSkinChoice(context: GarageContext, item: GarageSkin, owned: boolean) {
  const { state, actions } = context
  const { id } = item
  const snapshot = state.paintSnapshot
  const car = state.selected
  const equipped = equippedVehicleSkin(snapshot, car) === id
  const selected = state.preview?.id === id
  const action = id === VINTAGE_SKIN_ID ? 'garage-vintage-skin' : id === MONSTER_TRUCK_SKIN_ID ? 'garage-monster-truck-skin' : `garage-skin-${id}`
  const image = element('img', 'garage-skin-preview')
  image.alt = ''
  image.draggable = false
  const name = element('strong')
  bindVehicleSkin(id, image, label => { name.title = name.textContent = owned ? label : item.label })
  const control = createMenuAction('', action, () => selectGarageSkin(context, item, owned))
  const status = owned ? equipped ? 'Equipped · Tap to restore stock' : 'Equip' : selected ? 'Selected · Preview only' : 'Preview only'
  if (owned) skipMenuClick(control)
  control.classList.add('garage-skin-choice')
  control.setAttribute('aria-pressed', String(owned ? equipped : selected))
  control.append(image, name, element('span', 'garage-skin-state', status))
  control.disabled = owned && (!actions.outfit || Boolean(snapshot?.readOnly || snapshot?.unavailable))
  return control
}

function updateGaragePaintPanel(context: GarageContext): void {
  const { state, actions, view: { paintContent, paintTab } } = context
  const focused = document.activeElement
  const action = focused instanceof HTMLElement && paintContent.contains(focused) ? focused.dataset.action : undefined
  context.view.historyButton.hidden = !actions.history || !state.paintSnapshot || Boolean(state.paintSnapshot.unavailable)
  paintContent.replaceChildren(createGaragePaintPanel(state.selected, state.paintSnapshot, actions.paint))
  appendGarageNeonChoices(context)
  appendGarageVehicleSkin(context)
  if (action) {
    const replacement = [...paintContent.querySelectorAll<HTMLButtonElement>('button')].find(control => control.dataset.action === action)
    if (replacement && !replacement.disabled) replacement.focus({ preventScroll: true })
    else paintTab.focus({ preventScroll: true })
  }
}


function canEquipGarageAvatar(context: GarageContext, outfitId: string): boolean {
  const { state, actions } = context
  return Boolean(actions.outfit && state.paintSnapshot?.ownedOutfits?.includes(outfitId) &&
    !state.paintSnapshot.readOnly && !state.paintSnapshot.unavailable &&
    equippedAvatar(state.paintSnapshot.equippedOutfits, state.paintSnapshot.ownedOutfits ?? [])?.outfitId !== outfitId)
}


function avatarInspectAction(reward: Extract<RewardReveal, { kind: 'avatar' }>): string {
  return `garage-reveal-seasonal-${reward.outfitId}`
}



function openGarageAvatarReward(context: GarageContext, reward: Extract<RewardReveal, { kind: 'avatar' }>, triggerAction: string): void {
  const { state, actions, update, view: { outfitPanel } } = context
  if (!state.paintSnapshot?.ownedOutfits?.includes(reward.outfitId) || state.selected !== reward.car) return
  const reveal = createRewardReveal(reward, () => {
    update()
    Array.from(outfitPanel.querySelectorAll<HTMLButtonElement>('button')).find(button => button.dataset.action === triggerAction)?.focus()
  }, canEquipGarageAvatar(context, reward.outfitId) ? () => {
    if (canEquipGarageAvatar(context, reward.outfitId) && state.selected === reward.car) actions.outfit?.(reward.car, reward.outfitId)
    update()
  } : undefined)
  reveal.dataset.avatarOutfit = reward.outfitId
  outfitPanel.replaceChildren(reveal)
  reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus()
}


function setGarageCardScreen(context: GarageContext, open: boolean): void {
  const { frame, view } = context
  const title = frame.header.querySelector('.modal-title')
  if (title) title.textContent = open ? 'Racer cards' : context.mode.title
  frame.overlay.toggleAttribute('data-card-viewer', open)
  frame.overlay.querySelector('.modal-card')?.setAttribute('aria-label', open ? 'Racer card viewer' : context.mode.title)
  view.modeTabs.hidden = view.workspace.hidden = frame.footer.hidden = open
  if (open) view.error.hidden = true
}

function openGarageCard(context: GarageContext, award: RacerCardAward, trigger: HTMLButtonElement): void {
  const { state, actions, frame, update, view: { outfitPanel } } = context
  if (state.cardViewer) return
  const scrollTop = frame.body.scrollTop
  const triggerAction = trigger.dataset.action
  const close = () => {
    state.cardViewer?.root.remove()
    state.cardViewer = undefined
    setGarageCardScreen(context, false)
    update()
    frame.body.scrollTop = scrollTop
    const control = Array.from(outfitPanel.querySelectorAll<HTMLButtonElement>('button')).find(button => button.dataset.action === triggerAction)
    ;(control ?? context.view.outfitTab).focus({ preventScroll: true })
  }
  const viewer = createGarageCardViewer(award, {
    snapshot: () => state.paintSnapshot,
    canEquip: card => canEquipGarageAvatar(context, awardOutfit(card)),
    equip: card => actions.outfit?.(outfitCar(awardOutfit(card)) ?? card.car, awardOutfit(card), card.revealed ? undefined : card.week),
    acknowledge: card => actions.revealCard?.(card.week),
    close,
  })
  state.cardViewer = viewer
  setGarageCardScreen(context, true)
  frame.body.append(viewer.root)
  frame.body.scrollTop = 0
  viewer.focus()
}


function isPaintSubpage(tab: GarageTab): boolean { return tab === 'collection' || tab === 'history' }

function updateGarageCollection(context: GarageContext): void {
  const { state, actions, mode, setTab, view: { performanceTab, paintTab, collectionTab, workspace, layout, tabs, collectionPanel } } = context
  performanceTab.setAttribute('aria-pressed', String(state.activeTab === 'performance'))
  paintTab.setAttribute('aria-pressed', String(state.activeTab === 'paint' || isPaintSubpage(state.activeTab)))
  collectionTab.setAttribute('aria-pressed', String(isPaintSubpage(state.activeTab)))
  collectionTab.disabled = !state.paintSnapshot || Boolean(state.paintSnapshot.unavailable)
  workspace.hidden = layout.hidden = isPaintSubpage(state.activeTab) || state.activeTab === 'reactions'
  tabs.hidden = mode.tuneOnly || workspace.hidden || state.activeTab === 'paint'
  collectionPanel.hidden = !isPaintSubpage(state.activeTab)
  if (state.activeTab === 'collection' && state.paintSnapshot) {
    collectionPanel.replaceChildren(state.paintSnapshot.unavailable
      ? element('p', 'modal-subtitle', state.paintSnapshot.error ?? 'Cloud inventory unavailable.')
      : createPaintCollection(state.paintSnapshot.ledger, state.paintSnapshot.readOnly ? undefined : actions.convert, questFeaturedPaintCar(state.paintSnapshot)))
    const toolbar = element('nav', 'garage-collection-toolbar')
    toolbar.setAttribute('aria-label', 'Paint collection navigation')
    toolbar.append(createMenuAction('‹ Appearance', 'garage-collection-back', () => { setTab('paint'); collectionTab.focus() }))
    if (actions.history && !state.paintSnapshot.unavailable) toolbar.append(createMenuAction('Reward history', 'garage-paint-history', () => openGarageHistory(context, 'collection')))
    toolbar.querySelector('[data-action="garage-paint-history"]')?.setAttribute('aria-label', 'Reward history')
    collectionPanel.prepend(toolbar)
  } else if (state.activeTab === 'history' && actions.history && state.paintSnapshot && !state.history) {
    const backLabels = { paint: 'Back to appearance', collection: 'Back to collection', outfits: 'Back to racers' }
    state.historyRevision = actions.historyRevision?.()
    state.history = createRewardHistory({ paint: actions.history, progression: actions.progressionHistory, snapshot: state.paintSnapshot },
      () => setTab(state.historyReturn), backLabels[state.historyReturn])
    collectionPanel.replaceChildren(state.history.root)
  }
}


function updateGarageReactions(context: GarageContext): void {
  const { state, actions, view: { reactionTab, reactionSection } } = context
  reactionTab.setAttribute('aria-pressed', String(state.activeTab === 'reactions'))
  reactionSection.hidden = state.activeTab !== 'reactions'
  if (state.activeTab === 'reactions' && actions.reactions) {
    if (!state.reactionPanel) { state.reactionPanel = createGarageReactionPanel(actions.reactions); reactionSection.append(state.reactionPanel.root) }
    else state.reactionPanel.refresh()
  }
}


function updateGarageFooter(context: GarageContext, edits: number): void {
  const { state, rematch, mode: { saveOnStart, weeklyPreparation, startLabel }, footer: { reset, save, raceAgain, status } } = context
  reset.hidden = save.hidden = state.activeTab !== 'performance'
  save.disabled = edits === 0
  raceAgain.hidden = !rematch || isPaintSubpage(state.activeTab) || state.activeTab === 'reactions'
  raceAgain.disabled = !saveOnStart && edits > 0
  if (saveOnStart) raceAgain.textContent = edits || state.retrySaveRequired
    ? weeklyPreparation ? 'Save & start Weekly Cup' : 'Save & retry'
    : startLabel
  status.textContent = footerStatus(edits, state.activeTab, state.paintSnapshot)
}


function footerStatus(edits: number, tab: GarageTab, snapshot: QuestSnapshot | undefined): string {
  if (edits) return 'Unsaved tuning changes'
  if (tab === 'performance') return 'All changes saved'
  if (tab === 'reactions') return ''
  return snapshot?.error ?? (snapshot?.readOnly || !snapshot ? 'Cosmetics unavailable' : 'Cosmetics save automatically')
}



function updateGarageArtwork(context: GarageContext): void {
  const { state, frame, remaining, changed, view: { hero, art, title, choices, choiceStates } } = context
  const spec = CAR_SPECS[state.selected]
  const equipped = getCarPaint(state.paintSnapshot?.ledger.paintGarage, state.selected).equipped
  const color = equipped === 'factory' ? spec.color : PAINT_COLORS[equipped].swatch
  frame.overlay.style.setProperty('--garage-accent', spec.color)
  hero.style.setProperty('--garage-accent', color)
  const skin = state.preview?.id ?? equippedVehicleSkin(state.paintSnapshot, state.selected)
  const key = `${state.selected}:${equipped}:${skin ?? ''}`
  const display = { tab: state.activeTab, key, previousKey: state.artKey, target: art, car: state.selected, paint: equipped, skin, name: spec.name }
  syncVehicleArtwork(display)
  if (display.previousKey !== key && state.activeTab === 'paint' && needsStudioArt(state.selected, skin)) {
    void loadStudioSkin(skin).then(() => {
      if (state.artKey !== key) return
      title.textContent = state.preview?.label ?? vehicleSkinDefinition(skin).label
      syncVehicleArtwork({ ...display, previousKey: '' })
    }, () => { if (state.artKey === key) title.textContent = 'Skin preview unavailable' })
  }
  if (state.activeTab === 'paint') state.artKey = key
  else state.artKey = ''
  title.textContent = state.preview?.label ?? (skin ? vehicleSkinDefinition(skin).label : spec.name)
  updateCarChoices(choices, choiceStates, state.selected, remaining, changed)
}


function updateCarChoices(controls: Map<CarId, HTMLButtonElement>, states: Map<CarId, HTMLElement>, selectedCar: CarId,
  pointsRemaining: (car: CarId) => number, hasChanges: (car: CarId) => boolean): void {
  for (const [car, choice] of controls) {
    choice.setAttribute('aria-pressed', String(car === selectedCar))
    const free = pointsRemaining(car), edited = hasChanges(car)
    const indicator = states.get(car)
    if (indicator) indicator.textContent = free > 0 ? `+${free} free` : edited ? 'Edited' : ''
    choice.dataset.draftState = edited ? 'edited' : 'ready'
    choice.setAttribute('aria-label', `${CAR_SPECS[car].name}, ${free > 0 ? `${free} points available` : edited ? 'edited' : 'ready'}`)
  }
}

function syncVehicleArtwork({ tab, key, previousKey, target, car, paint, skin, name }: {
  tab: GarageTab; key: string; previousKey: string; target: HTMLElement; car: CarId;
  paint: PaintChoice; skin: VehicleSkinId | undefined; name: string
}): void {
  if (tab !== 'paint') { target.replaceChildren(); return }
  if (previousKey === key) return
  const bitmap = getVehicleBodyBitmap(car, skin)
  const painted = paint !== 'factory' && skin !== SLEIGH_SKIN_ID
  const preview = bitmap && painted ? createPaintedVehicleBitmap(bitmap, car, paint, { skin }) : element('img')
  preview.classList.add('garage-car-art')
  const bodyName = skin ? vehicleSkinDefinition(skin).label : name
  const label = painted ? `${bodyName} in ${PAINT_COLORS[paint].label}` : bodyName
  if (preview instanceof HTMLImageElement) {
    preview.src = vehicleSkinUrl(car, skin)
    preview.alt = label
    preview.draggable = false
  } else {
    preview.setAttribute('role', 'img')
    preview.setAttribute('aria-label', label)
  }
  target.replaceChildren(preview)
}



function updateGarage(context: GarageContext): void {
  const { state, actions, frame, mode, changed, remaining, clearHistory, view: { paintTab, collectionTab, tuning, outfitTab, outfitPanel, hero, layout, panel, paintPanel, modeTabs, workspace, collectionPanel, reactionSection }, footer: { confirmation } } = context
  collectionTab.hidden = !state.paintSnapshot
  paintTab.hidden = !state.paintSnapshot && !actions.previewCatalog
  if ((paintTab.hidden || (!state.paintSnapshot && isPaintSubpage(state.activeTab))) && state.activeTab !== 'performance' && state.activeTab !== 'outfits' && state.activeTab !== 'reactions') { clearHistory(); state.activeTab = 'performance' }
  updateGarageArtwork(context)
  tuning.update(state.selected, state.draft[state.selected], remaining(state.selected))
  const edits = CAR_IDS.filter(changed).length
  updateGarageCollection(context)
  updateGarageReactions(context)
  outfitTab.setAttribute('aria-pressed', String(state.activeTab === 'outfits'))
  outfitPanel.hidden = state.activeTab !== 'outfits'
  if (state.activeTab === 'outfits') {
    renderGarageRacerCollection(outfitPanel, state.selected, state.paintSnapshot, {
      equip: actions.outfit, inspectCard: (award, trigger) => openGarageCard(context, award, trigger), inspectAvatar: (reward, trigger) => openGarageAvatarReward(context, reward, trigger),
    })
    if (actions.history && state.paintSnapshot && !state.paintSnapshot.unavailable) {
      outfitPanel.prepend(createMenuAction('Reward history', 'garage-racer-history', () => openGarageHistory(context, 'outfits')))
    }
  }
  hero.hidden = state.activeTab !== 'paint'
  frame.overlay.dataset.garageView = state.activeTab
  layout.classList.toggle('garage-layout--racers', state.activeTab === 'outfits')
  layout.classList.toggle('garage-layout--tune', state.activeTab === 'performance')
  panel.hidden = state.activeTab !== 'performance'
  paintPanel.hidden = state.activeTab !== 'paint'
  updateGarageFooter(context, edits)
  modeTabs.hidden = mode.tuneOnly || !confirmation.hidden
  context.view.tools.hidden = hero.hidden || !confirmation.hidden
  if (!confirmation.hidden) { workspace.hidden = collectionPanel.hidden = reactionSection.hidden = true; frame.footer.hidden = true }
  else frame.footer.hidden = false
  if (state.activeTab === 'paint') updateGaragePaintPanel(context)
}


function refreshOpenHistory(context: GarageContext, snapshot: QuestSnapshot | undefined): void {
  const { state, actions } = context
  if (state.activeTab !== 'history') return
  if (!snapshot || snapshot.unavailable) {
    context.clearHistory()
    state.activeTab = 'performance'
    return
  }
  const revision = actions.historyRevision?.()
  const changed = actions.historyRevision ? revision !== state.historyRevision : snapshot !== state.paintSnapshot
  state.historyRevision = revision
  if (changed) state.history?.refresh(snapshot)
}

function syncSkinOwnership(state: GarageState, snapshot: QuestSnapshot | undefined) {
  if (state.preview && (!snapshot || ownsSkin(snapshot, state.preview.id))) clearPreview(state)
  state.paintSnapshot = snapshot
}

function refreshGarage(context: GarageContext, snapshot: QuestSnapshot | undefined, nextNotice: string | null): void {
  const { state, update, view: { error, outfitPanel } } = context
  const newlyOwned = (id: string) => state.paintSnapshot !== undefined &&
    !state.paintSnapshot.ownedOutfits?.includes(id) && Boolean(snapshot?.ownedOutfits?.includes(id))
  const newAvatar = state.activeTab === 'outfits' && snapshot?.avatarRewards?.find(reward =>
    reward.outfitId.startsWith(`${state.selected}:`) && newlyOwned(reward.outfitId))
  const reward = newAvatar ? seasonalAvatarReveal(newAvatar, false) : undefined
  refreshOpenHistory(context, snapshot)
  syncSkinOwnership(state, snapshot)
  error.textContent = nextNotice ?? ''
  error.hidden = !nextNotice || nextNotice === 'Garage builds saved.'
  if (state.cardViewer) {
    error.hidden = true
    if (state.cardViewer.refresh()) return
    state.cardViewer.cancel()
    return
  }
  const active = outfitPanel.querySelector<HTMLElement>('[data-avatar-outfit]')
  const activeId = active?.dataset.avatarOutfit
  if (state.activeTab === 'outfits' && activeId && snapshot?.ownedOutfits?.includes(activeId)) {
    const equip = active?.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
    if (equip) equip.disabled = !canEquipGarageAvatar(context, activeId)
    return
  }
  update()
  if (reward?.kind === 'avatar') openGarageAvatarReward(context, reward, avatarInspectAction(reward))
}

