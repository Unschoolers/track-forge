import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import { createGarageReactionPanel } from '@/ui/components/garageReactionPanel'
import type { ReactionGarageActions } from '@/ui/components/reactionGarageActions'
import { cardRewardReveal, seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import type { RacerCardAward } from '@/domain/progression/racerCards'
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
import { canApplyVehicleFinish, createPaintedVehicleBitmap, createShopVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { getCarPaint, PAINT_COLORS, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import { SHOP_EFFECTS, isShopFinish } from '@/domain/progression/shopCatalog'
import { effectPalette, resolveShopAppearance, shopAppearanceWithTrial, shopTrialItem, shopEffectColor, type ShopAppearance } from '@/domain/progression/shopAppearance'
import { GarageEquipmentPanel, type EquipGarageItem } from '@/ui/components/garageEquipment'
import { createShopPreview, type ShopPreviewItem } from '@/ui/components/shopPreview'
import { questFeaturedPaintCar, type QuestSnapshot } from '@/application/progression/questService'
import { equippedAvatar } from '@/domain/progression/outfits'
import { createRewardHistory } from '@/ui/components/rewardHistory'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import { createPaintCollection, type ConvertPaint } from '@/ui/components/paintCollection'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createGaragePaintPanel } from '@/ui/components/garagePaintPanel'
import { element, button, createUiSurface } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { emitMenuSound, skipMenuClick } from '@/ui/menuSound'
import { createModalFrame, setModalTitle } from '@/ui/modals/modalFrame'
import { createGarageCardViewer, type GarageCardViewer } from './garageCardViewer'
import { renderGarageRacerCollection } from './garageRacerCollection'
import { createGarageTuningPanel, updateGarageRematchActions } from './garageTuningPanel'
import { GarageShopAvailability } from './garageShopAvailability'
import type { ReadShopTrialConfig } from '@/application/race/shopTrialConfig'

type GarageTab = 'performance' | 'paint' | 'shop' | 'collection' | 'outfits' | 'history' | 'reactions'
const refreshers = new WeakMap<HTMLElement, (snapshot: QuestSnapshot | undefined, notice: string | null) => void>()

export function refreshGarageModal(modal: HTMLElement, snapshot: QuestSnapshot | undefined, notice: string | null): boolean {
  const refresh = refreshers.get(modal)
  if (!refresh) return false
  refresh(snapshot, notice)
  return true
}

type GarageMode = boolean | 'pause' | 'weekly-cup' | 'weekly-cup-stock'

function garageSubtitle(mode: GarageMode, car: CarId): string {
  if (mode === true) return `${CAR_SPECS[car].name} · ${CAR_SPECS[car].role}`
  if (mode === 'weekly-cup-stock') return 'Weekly Cup uses stock performance.'
  return mode === 'weekly-cup' ? 'Weekly Cup preparation' : ''
}

function garageModePresentation(mode: GarageMode, car: CarId) {
  const weeklyPreparation = mode === 'weekly-cup'
  const stockCup = mode === 'weekly-cup-stock'
  const resultRematch = mode === true
  const tuneOnly = resultRematch || weeklyPreparation
  const pauseRetry = mode === 'pause'
  const saveOnStart = pauseRetry || weeklyPreparation
  return {
    weeklyPreparation, tuneOnly, stockCup, resultRematch, lockCar: tuneOnly || stockCup, saveOnStart,
    title: weeklyPreparation ? `Tune ${CAR_SPECS[car].name} Car` : tuneOnly ? 'Tune car' : 'Garage',
    subtitle: garageSubtitle(mode, car),
    startLabel: weeklyPreparation ? 'Start Weekly Cup' : pauseRetry ? 'Retry' : 'Race again',
    startAction: weeklyPreparation ? 'start-weekly-cup' : 'garage-race-again',
    saveStyle: saveOnStart ? 'secondary' as const : 'primary' as const,
    startStyle: saveOnStart ? 'primary' as const : 'secondary' as const,
  }
}

type GarageSkin = { id: VehicleSkinId; label: string }
type GarageActions = {
  equip?: EquipGarageItem
  openStore?: (car: CarId, draft: PlayerBuilds, exchange: boolean) => void
  previewCatalog?: (signal: AbortSignal) => Promise<readonly GarageSkin[]>
  testDrive?: (car: CarId, skin: VehicleSkinId, signal: AbortSignal) => void | Promise<void>
  shopTestDrive?: (appearance: ShopAppearance, draft: PlayerBuilds, signal: AbortSignal) => void | Promise<void>
  shopTrialUnavailable?: string | undefined
  loadShopTrialConfig?: ReadShopTrialConfig
  close: () => void; save: (builds: PlayerBuilds, car: CarId) => boolean | undefined; raceAgain?: () => void; paint?: (car: CarId, paint: PaintChoice) => void; convert?: ConvertPaint; outfit?: (car: CarId, outfitId: string, revealWeek?: number) => void; revealCard?: (week: number) => void; history?: (before?: number, signal?: AbortSignal) => Promise<PaintHistoryPage>; progressionHistory?: (signal?: AbortSignal) => Promise<ProgressionHistory>; historyRevision?: () => number | undefined; registerCleanup?: (cleanup: () => void) => void; reactions?: ReactionGarageActions }
type GarageFrame = ReturnType<typeof createModalFrame>
type GarageModeView = ReturnType<typeof garageModePresentation>

interface GarageState {
  equipment: GarageEquipmentPanel
  paintSnapshot: QuestSnapshot | undefined
  activeTab: GarageTab
  history: ReturnType<typeof createRewardHistory> | undefined
  historyRevision: number | undefined
  historyReturn: 'paint' | 'collection' | 'outfits'
  saved: PlayerBuilds
  draft: Record<CarId, PlayerBuilds[CarId]>
  selected: CarId
  shopAvailability: GarageShopAvailability
  shop?: { item: ShopPreviewItem; color?: PaintColor | undefined } | undefined
  shopReturnScroll?: number
  artError?: string | undefined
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

interface GarageOptions {
  notice?: (string | null) | undefined
  initialPaint?: QuestSnapshot | undefined
  showCards?: boolean | undefined
  initialDraft?: PlayerBuilds | undefined
  restoreShop?: ShopAppearance | undefined
  restoreTab?: 'paint' | 'collection' | undefined
  rematch?: GarageMode | undefined
  multiplayer?: boolean | undefined
}

function initialGarageState(initial: PlayerBuilds | undefined, initialCar: CarId, actions: GarageActions,
  mode: GarageModeView, { multiplayer, initialPaint, initialDraft, restoreTab, showCards }: GarageOptions): GarageState {
  const saved = createPlayerBuilds(initial ?? DEFAULT_PLAYER_BUILDS)
  const appearanceFirst = multiplayer || mode.stockCup
  return {
    equipment: new GarageEquipmentPanel(),
    paintSnapshot: initialPaint, activeTab: restoreTab ?? (appearanceFirst ? 'paint' : showCards && !mode.tuneOnly ? 'outfits' : 'performance'),
    history: undefined, historyRevision: actions.historyRevision?.(), historyReturn: 'collection', saved,
    draft: { ...(initialDraft ? createPlayerBuilds(initialDraft) : saved) }, selected: initialCar,
    lifetime: new AbortController(), shopAvailability: new GarageShopAvailability(actions.loadShopTrialConfig), artKey: '', retrySaveRequired: false, reactionPanel: undefined, cardViewer: undefined,
  }
}

export function createGarageModal(initial: PlayerBuilds | undefined, initialCar: CarId, actions: GarageActions,
  options: GarageOptions = {}): HTMLElement {
  const { notice = null, showCards = false, restoreShop, rematch = false, multiplayer } = options
  const mode = garageModePresentation(rematch, initialCar)
  const subtitle = multiplayer ? 'Multiplayer uses stock performance. Saved tuning applies to solo races.' : mode.subtitle
  const frame = createModalFrame(mode.title, subtitle, () => requestGarageBack(context),
    mode.resultRematch ? 'garage-modal garage-rematch-tune' : 'garage-modal', 'screen')
  const state = initialGarageState(initial, initialCar, actions, mode, options)
  const clearHistory = () => { state.history?.dispose(); state.history = undefined }
  actions.registerCleanup?.(() => { disposeSkinPreview(state); clearHistory() })
  const changed = (car: CarId) => PLAYER_ATTRIBUTES.some(attribute => state.draft[car][attribute] !== state.saved[car][attribute])
  const remaining = (car: CarId) => PLAYER_STAT_BUDGET - PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + state.draft[car][attribute], 0)
  const update = () => updateGarage(context)
  const setTab = (tab: GarageTab) => setGarageTab(context, tab)
  const view = createGarageView(frame, state, actions, { initialCar, mode, notice, showRacers: showCards }, {
    openHistory: () => openGarageHistory(context, 'paint'),
    selectCar: car => selectGarageCar(context, car),
    openShop: () => openStorefront(context, false),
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
  if (restoreShop?.car === initialCar && shopAvailable(actions, mode)) {
    openGarageShop(context, restoreShop)
    queueMicrotask(() => { if (frame.overlay.isConnected && state.activeTab === 'shop') focusShopItem(context) })
  } else update()
  return frame.overlay
}

function createGarageCarTabs(initialCar: CarId, lockCar: boolean, selectCar: (car: CarId) => void) {
  const tabs = element('nav', 'garage-car-tabs')
  tabs.setAttribute('aria-label', 'Choose a garage car')
  const choices = new Map<CarId, HTMLButtonElement>()
  const choiceStates = new Map<CarId, HTMLElement>()
  for (const car of CAR_IDS) {
    if (lockCar && car !== initialCar) continue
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
  { initialCar, mode, notice, showRacers }: { initialCar: CarId; mode: GarageModeView; notice: string | null; showRacers: boolean }, callbacks: {
    openHistory: () => void
    openShop: () => void
    selectCar: (car: CarId) => void
    tune: Parameters<typeof createGarageTuningPanel>[0]
    setTab: (tab: GarageTab) => void
  }) {
  const { tabs, choices, choiceStates } = createGarageCarTabs(initialCar, mode.lockCar, callbacks.selectCar)
  const hero = createUiSurface('section', mode.resultRematch ? 'garage-rematch-art' : 'garage-hero', 'artwork')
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
  previous.hidden = next.hidden = mode.lockCar
  title.setAttribute('aria-live', 'polite')
  if (mode.resultRematch) hero.append(art)
  else hero.append(previous, title, next, art)
  const tuning = createGarageTuningPanel(callbacks.tune, mode.resultRematch)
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
  paintPanel.setAttribute('aria-label', 'Car appearance')
  const paintContent = element('div')
  const shopEntry = createMenuAction(actions.openStore ? 'Shop' : 'Shop preview', 'garage-open-shop', callbacks.openShop)
  shopEntry.classList.add('garage-shop-entry')
  if (actions.openStore) shopEntry.setAttribute('aria-label', 'Open Shop to preview and buy finishes and effects')
  const shopContent = element('div', 'garage-shop-content')
  paintPanel.append(shopEntry, paintContent)
  const outfitPanel = createUiSurface('section', 'garage-racer-collection', 'artwork')
  outfitPanel.setAttribute('aria-label', 'Racer outfits')
  outfitPanel.hidden = true
  const layout = element('div', 'garage-layout')
  if (mode.resultRematch) frame.header.append(hero)
  else layout.append(hero)
  if (!mode.stockCup) layout.append(panel)
  layout.append(paintPanel, shopContent, outfitPanel)
  const error = element('p', 'garage-error', notice ?? '')
  error.hidden = !notice
  error.setAttribute('role', 'alert')
  // Layout only: existing selectors and active content panels own their glass.
  const workspace = createUiSurface('div', 'garage-workspace', 'dense')
  workspace.append(tabs, layout)
  frame.body.append(error, workspace, collectionPanel, reactionSection)
  return { tools, historyButton, tabs, choices, choiceStates, hero, art, title, tuning, panel, modeTabs, performanceTab, paintTab,
    collectionTab, outfitTab, reactionTab, reactionSection, collectionPanel, paintPanel, paintContent, shopEntry, shopContent, outfitPanel, layout, error, workspace }
}

function createGarageFooter(frame: GarageFrame, state: GarageState, mode: GarageModeView, actions: GarageActions, callbacks: {
  update: () => void; saveDraft: () => boolean; changed: (car: CarId) => boolean; cancelBack: () => void
}) {
  const { startLabel, startAction, saveStyle, startStyle, saveOnStart } = mode
  const { update, saveDraft, changed, cancelBack } = callbacks
  const reset = createMenuAction('Reset build', 'garage-reset', () => { clearPreview(state); state.draft[state.selected] = DEFAULT_PLAYER_BUILDS[state.selected]; update() })
  reset.setAttribute('aria-label', 'Reset selected car')
  const status = element('p', mode.resultRematch ? 'visually-hidden' : 'garage-save-status')
  status.setAttribute('role', 'status')
  const save = createMenuAction('Save', 'garage-save', () => {
    if (saveDraft() && mode.resultRematch && !raceAgain.hidden) raceAgain.focus({ preventScroll: true })
  }, saveStyle)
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
  if (state.equipment.dismiss()) return
  if (state.cardViewer) { state.cardViewer.dismiss(); return }
  if (!confirmation.hidden) { cancelGarageBack(context); return }
  if (state.activeTab === 'history') { setTab(state.historyReturn); return }
  if (state.activeTab === 'collection') { setTab('paint'); return }
  if (state.activeTab === 'shop') { closeGarageShop(context); return }
  clearPreview(state)
  if (!CAR_IDS.some(changed)) { disposeSkinPreview(state); actions.close(); return }
  confirmation.hidden = false
  update()
  keep.focus()
}

function setGarageTab(context: GarageContext, tab: GarageTab): void {
  const { mode, state, clearHistory, update } = context
  if (mode.tuneOnly && tab !== 'performance') return
  if (mode.stockCup && tab !== 'paint' && !isPaintSubpage(tab)) return
  if (tab !== 'paint' || state.activeTab === 'shop') clearPreview(state)
  if (tab !== 'history') clearHistory()
  state.activeTab = tab
  update()
}
function openStorefront(context: GarageContext, exchange: boolean): void {
  const { state, actions } = context
  if (actions.openStore) actions.openStore(state.selected, createPlayerBuilds(state.draft), exchange)
  else openGarageShop(context)
}

function shopAvailable(actions: GarageActions, mode: GarageModeView): boolean {
  return !mode.lockCar && Boolean(actions.openStore || actions.shopTestDrive || actions.shopTrialUnavailable)
}

function selectGarageCar({ state, mode, update }: GarageContext, car: CarId): void {
  if (mode.lockCar) return
  const shop = state.shop
  clearPreview(state)
  state.shop = shop
  state.selected = car
  update()
}

function openGarageShop(context: GarageContext, restore?: ShopAppearance): void {
  const { state, frame, actions, mode, update } = context
  if (!shopAvailable(actions, mode) || state.lifetime.signal.aborted) return
  clearPreview(state)
  state.shopReturnScroll = frame.body.scrollTop
  state.activeTab = 'shop'
  const item = (restore && shopTrialItem(restore)) ?? 'metallic'
  state.shop = { item, color: shopEffectColor(restore, item) }
  setModalTitle(frame, 'Shop preview')
  state.shopAvailability.open(update)
  focusShopItem(context)
}

function closeGarageShop({ state, frame, mode, setTab, view: { shopEntry } }: GarageContext): void {
  if (state.activeTab !== 'shop') return
  state.shopAvailability.close()
  setModalTitle(frame, mode.title)
  setTab('paint')
  frame.body.scrollTop = state.shopReturnScroll ?? 0
  shopEntry.focus({ preventScroll: true })
}

function focusShopItem({ state, view: { shopContent } }: GarageContext): void {
  const { item } = garageShopAppearance(state)
  const control = shopContent.querySelector<HTMLButtonElement>(item ? `[data-action="shop-preview-${item}"]` : '[data-action="shop-preview-back"]')
  control?.focus({ preventScroll: true })
}

function garageShopAppearance(state: GarageState) {
  const garage = state.paintSnapshot?.ledger.paintGarage
  const colors = effectPalette(garage)
  const selectedColor = state.shop?.color
  const color = selectedColor && colors.includes(selectedColor) ? selectedColor : colors[0]
  const items = state.shopAvailability.items(state.selected)
  const requested = state.shop?.item
  const item = requested && items.includes(requested) ? requested : items[0]
  const skin = equippedVehicleSkin(state.paintSnapshot, state.selected)
  const appearance = item ? resolveShopAppearance({ car: state.selected, garage, skin, item, color }) : undefined
  return { items, item, colors, color, appearance, stockBody: isShopFinish(item) && skin === SLEIGH_SKIN_ID }
}

function shopNeedsStockBody(appearance: ShopAppearance | undefined): boolean {
  if (!appearance || appearance.finish === 'matte' || !isStudioSkinId(appearance.skin) || needsStudioArt(appearance.car, appearance.skin)) return false
  const bitmap = getVehicleBodyBitmap(appearance.car, appearance.skin)
  return Boolean(bitmap && !canApplyVehicleFinish(bitmap))
}

function shopArtworkKey(appearance: ShopAppearance | undefined): string {
  if (!appearance) return ''
  const effects = SHOP_EFFECTS.map(effect => appearance[effect] ?? '').join(':')
  return `${appearance.car}:${appearance.paint}:${appearance.skin ?? ''}:${appearance.finish}:${effects}`
}

function selectShopItem({ state, update }: GarageContext, item: ShopPreviewItem, color?: PaintColor): void {
  if (state.activeTab !== 'shop' || state.driving || state.lifetime.signal.aborted) return
  if (state.artError) state.artKey = ''
  state.artError = undefined
  state.driveError = false
  state.shop = { item, color }
  update()
}

function updateGarageShop(context: GarageContext, shop: ReturnType<typeof garageShopAppearance>, artworkStatus: string | undefined): void {
  const { state, actions, view: { shopContent } } = context
  const focus = document.activeElement
  const focusedAction = focus instanceof HTMLElement && shopContent.contains(focus) ? focus.dataset.action : undefined
  const driveUnavailable = state.shopAvailability.status() ?? actions.shopTrialUnavailable ?? artworkStatus
  const preview = createShopPreview({ ...shop, driveUnavailable, driving: Boolean(state.driving), driveError: Boolean(state.driveError) }, {
    selectItem: item => selectShopItem(context, item, state.shop?.color),
    selectColor: color => { if (shop.item) selectShopItem(context, shop.item, color) },
    drive: () => startShopTestDrive(context, shop.appearance, driveUnavailable),
    close: () => closeGarageShop(context),
  })
  shopContent.replaceChildren(preview)
  if (focusedAction) {
    const next = preview.querySelector<HTMLButtonElement>(`[data-action="${focusedAction}"]:not(:disabled)`)
    if (next) next.focus({ preventScroll: true })
    else preview.querySelector<HTMLButtonElement>('[data-action="shop-preview-back"]')?.focus({ preventScroll: true })
  }
}

function startShopTestDrive(context: GarageContext, appearance: ShopAppearance | undefined, blocked: string | undefined): void {
  const { state, actions: { shopTestDrive } } = context
  if (!appearance || blocked || !shopTestDrive || state.activeTab !== 'shop') return
  const current = garageShopAppearance(state).appearance
  if (shopArtworkKey(current) !== shopArtworkKey(appearance)) return
  void runGarageTestDrive(context, signal => shopTestDrive(appearance, createPlayerBuilds(state.draft), signal))
}

function openGarageHistory(context: GarageContext, from: GarageState['historyReturn']): void {
  context.state.historyReturn = from
  context.setTab('history')
}

function setGarageGlow(art: HTMLElement, color: PaintColor | undefined): void {
  if (color) art.style.setProperty('--underglow', PAINT_COLORS[color].swatch)
  else art.style.removeProperty('--underglow')
}

function garageEquippedAppearance({ selected: car, paintSnapshot, preview }: GarageState) {
  const skin = preview?.id ?? equippedVehicleSkin(paintSnapshot, car)
  const bitmap = skin && getVehicleBodyBitmap(car, skin)
  const fixedBody = skin === SLEIGH_SKIN_ID || Boolean(bitmap && !canApplyVehicleFinish(bitmap))
  const equipped = equippedShopAppearance({ car, garage: paintSnapshot?.ledger.paintGarage,
    skin: fixedBody ? undefined : skin, wallet: preview ? undefined : paintSnapshot?.shop })
  const appearance = fixedBody ? { ...equipped, skin, paint: 'factory' as const, finish: 'matte' as const } : equipped
  return { appearance, fixedBody, selectedFinish: equipped.finish }
}

function cancelPreviewDrive(state: GarageState): void {
  state.driving?.abort()
  state.driving = undefined
  state.driveError = false
}

function clearPreview(state: GarageState): void {
  cancelPreviewDrive(state)
  state.preview = undefined
  state.shop = undefined
  state.artError = undefined
}

function disposeSkinPreview(state: GarageState): void {
  clearPreview(state)
  state.artKey = ''
  state.shopAvailability.close()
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
  paintContent.append(section)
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
    () => startTestDrive(context, preview, selected), 'primary')
  drive.disabled = Boolean(state.driving)
  heading.append(drive)
}

function startTestDrive(context: GarageContext, preview: GarageSkin, selected: CarId): void {
  const { actions: { testDrive }, state } = context
  if (!testDrive || state.preview !== preview || state.selected !== selected) return
  void runGarageTestDrive(context, signal => testDrive(selected, preview.id, signal))
}

async function runGarageTestDrive({ state, update }: GarageContext, launch: (signal: AbortSignal) => void | Promise<void>): Promise<void> {
  if (state.driving || state.lifetime.signal.aborted) return
  const drive = new AbortController()
  state.driving = drive
  state.driveError = false
  update()
  try {
    await launch(drive.signal)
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

function updateGaragePaintPanel(context: GarageContext, appearance: ReturnType<typeof garageEquippedAppearance>): void {
  const { state, actions, view: { paintContent, paintTab, shopEntry } } = context
  shopEntry.hidden = !shopAvailable(actions, context.mode)
  const focused = document.activeElement
  const action = focused instanceof HTMLElement && paintContent.contains(focused) ? focused.dataset.action : undefined
  context.view.historyButton.hidden = !actions.history || !state.paintSnapshot || Boolean(state.paintSnapshot.unavailable)
  const snapshot = state.paintSnapshot
  const controls = state.equipment.render({ ...appearance, snapshot, equip: state.preview ? undefined : actions.equip }, shop => {
    if (state.lifetime.signal.aborted) return
    if (shop && state.paintSnapshot) state.paintSnapshot = { ...state.paintSnapshot, shop }
    context.update()
  })
  paintContent.replaceChildren(createGaragePaintPanel(state.selected, snapshot, actions.paint, appearance.fixedBody), controls)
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
  } : undefined, false, { fullscreen: false, neutral: false, readHistory: actions.progressionHistory })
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
  const viewer = createGarageCardViewer(cardRewardReveal(award), {
    snapshot: () => state.paintSnapshot,
    canEquip: id => canEquipGarageAvatar(context, id),
    equip: actions.outfit,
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

function isAppearanceView(tab: GarageTab): boolean { return tab === 'paint' || tab === 'shop' }

function updateGarageCollection(context: GarageContext): void {
  const { state, actions, mode, setTab, view: { performanceTab, paintTab, collectionTab, workspace, layout, tabs, collectionPanel } } = context
  performanceTab.setAttribute('aria-pressed', String(state.activeTab === 'performance'))
  paintTab.setAttribute('aria-pressed', String(state.activeTab === 'paint' || isPaintSubpage(state.activeTab)))
  collectionTab.setAttribute('aria-pressed', String(isPaintSubpage(state.activeTab)))
  collectionTab.disabled = !state.paintSnapshot || Boolean(state.paintSnapshot.unavailable)
  workspace.hidden = layout.hidden = isPaintSubpage(state.activeTab) || state.activeTab === 'reactions'
  tabs.hidden = mode.lockCar || workspace.hidden || isAppearanceView(state.activeTab)
  collectionPanel.hidden = !isPaintSubpage(state.activeTab)
  if (state.activeTab === 'collection' && state.paintSnapshot) {
    collectionPanel.replaceChildren(state.paintSnapshot.unavailable
      ? element('p', 'modal-subtitle', state.paintSnapshot.error ?? 'Cloud inventory unavailable.')
      : createPaintCollection(state.paintSnapshot.ledger, state.paintSnapshot.readOnly ? undefined : actions.convert, questFeaturedPaintCar(state.paintSnapshot)))
    const toolbar = element('nav', 'garage-collection-toolbar')
    toolbar.setAttribute('aria-label', 'Paint collection navigation')
    toolbar.append(createMenuAction('‹ Appearance', 'garage-collection-back', () => { setTab('paint'); collectionTab.focus() }))
    if (actions.history && !state.paintSnapshot.unavailable) toolbar.append(createMenuAction('Reward history', 'garage-paint-history', () => openGarageHistory(context, 'collection')))
    if (actions.openStore) toolbar.append(createMenuAction('Sell SR cans', 'garage-sell-sr', () => openStorefront(context, true)))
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
  const { state, actions, rematch, mode: { saveOnStart, weeklyPreparation, startLabel, resultRematch }, footer: { reset, save, raceAgain, status } } = context
  reset.hidden = save.hidden = state.activeTab !== 'performance'
  save.disabled = edits === 0
  raceAgain.hidden = !actions.raceAgain || !rematch || isPaintSubpage(state.activeTab) || state.activeTab === 'reactions'
  raceAgain.disabled = !saveOnStart && edits > 0
  if (resultRematch) updateGarageRematchActions(save, raceAgain, edits > 0)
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
function updateGarageShopArtwork(context: GarageContext, shop: ReturnType<typeof garageShopAppearance> | undefined, equipped: ReturnType<typeof garageEquippedAppearance> | undefined) {
  const trial = shop?.appearance
  const stockBody = shopNeedsStockBody(trial)
  const look = shopAppearanceWithTrial(equipped?.appearance, trial)
  const art = stockBody && look ? { ...look, skin: undefined } : look
  const fixed = trial?.finish === 'matte' && equipped?.fixedBody
  return { stockBody, unavailable: updateGarageArtwork(context, fixed && art ? { ...art, paint: 'factory' } : art) }
}

function updateGarageArtwork(context: GarageContext, appearance: ShopAppearance | undefined): string | undefined {
  const { state, frame, remaining, changed, view: { hero, art, title, choices, choiceStates } } = context
  const { selected, activeTab, preview } = state
  const spec = CAR_SPECS[selected]
  const equipped = getCarPaint(state.paintSnapshot?.ledger.paintGarage, selected).equipped
  const paint = appearance?.paint ?? equipped
  const skin = appearance ? appearance.skin : preview?.id ?? equippedVehicleSkin(state.paintSnapshot, selected)
  const key = `${activeTab}:${selected}:${paint}:${skin ?? ''}:${shopArtworkKey(appearance)}`
  const visible = context.mode.resultRematch || isAppearanceView(activeTab)
  const display = { visible, tab: activeTab, key, previousKey: state.artKey, target: art, car: selected, paint, skin, name: spec.name, appearance }
  frame.overlay.style.setProperty('--garage-accent', spec.color)
  hero.style.setProperty('--garage-accent', paint === 'factory' ? spec.color : PAINT_COLORS[paint].swatch)
  setGarageGlow(art, appearance?.neon)
  syncVehicleArtwork(display)
  state.artKey = visible ? key : ''
  title.textContent = artworkTitle(state, display)
  const studioPending = visible && needsStudioArt(selected, skin)
  if (studioPending && display.previousKey !== key && state.artError !== key) loadGarageStudioArtwork(context, skin, key)
  updateCarChoices(choices, choiceStates, selected, remaining, changed)
  if (activeTab !== 'shop' || !appearance) return undefined
  return shopArtworkStatus(context, key, studioPending)
}

function shopArtworkStatus({ state, view: { art } }: GarageContext, key: string, studioPending: boolean): string | undefined {
  if (state.artError === key) return 'Vehicle preview unavailable. Select the item to retry.'
  if (studioPending) return 'Loading vehicle artwork…'
  return art.querySelector('canvas') ? undefined : 'Vehicle preview unavailable.'
}

function artworkTitle(state: GarageState, { key, skin, name }: { key: string; skin: VehicleSkinId | undefined; name: string }): string {
  if (state.artError === key) return 'Skin preview unavailable'
  return state.preview?.label ?? (skin ? vehicleSkinDefinition(skin).label : name)
}

function loadGarageStudioArtwork({ state, update }: GarageContext, skin: VehicleSkinId, key: string): void {
  const current = () => !state.lifetime.signal.aborted && state.artKey === key
  void loadStudioSkin(skin).then(() => {
    if (!current()) return
    if (needsStudioArt(state.selected, skin)) state.artError = key
    else state.artKey = ''
    update()
  }, () => {
    if (!current()) return
    state.artError = key
    update()
  })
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

function syncVehicleArtwork({ visible, tab, key, previousKey, target, car, paint, skin, name, appearance }: {
  visible: boolean; tab: GarageTab; key: string; previousKey: string; target: HTMLElement; car: CarId;
  paint: PaintChoice; skin: VehicleSkinId | undefined; name: string; appearance: ShopAppearance | undefined
}): void {
  if (!visible) { target.replaceChildren(); return }
  if (previousKey === key) return
  const bitmap = getVehicleBodyBitmap(car, skin)
  const painted = paint !== 'factory' && skin !== SLEIGH_SKIN_ID
  const preview = paintedVehicleArtwork(bitmap, { tab, car, paint, skin, appearance }) ?? element('img')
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

function paintedVehicleArtwork(bitmap: HTMLImageElement | undefined, { tab, car, paint, skin, appearance }: {
  tab: GarageTab; car: CarId; paint: PaintChoice; skin: VehicleSkinId | undefined; appearance: ShopAppearance | undefined
}): HTMLCanvasElement | undefined {
  if (!bitmap) return undefined
  if (appearance && (tab === 'shop' || appearance.streaks || appearance.smoke || appearance.lightTrails)) {
    return withShopEffectPreview(createShopVehicleBitmap(bitmap, appearance), appearance)
  }
  const finish = appearance?.finish ?? 'matte'
  if (paint !== 'factory' || finish !== 'matte') return createPaintedVehicleBitmap(bitmap, { car, paint, skin, finish })
  return undefined
}

function updateGarageOutfits(context: GarageContext): void {
  const { state, actions, view: { outfitTab, outfitPanel } } = context
  const open = state.activeTab === 'outfits'
  outfitTab.setAttribute('aria-pressed', String(open))
  outfitPanel.hidden = !open
  if (!open) return
  renderGarageRacerCollection(outfitPanel, state.selected, state.paintSnapshot, {
    equip: actions.outfit, inspectCard: (award, trigger) => openGarageCard(context, award, trigger), inspectAvatar: (reward, trigger) => openGarageAvatarReward(context, reward, trigger),
  })
  if (actions.history && state.paintSnapshot && !state.paintSnapshot.unavailable) {
    outfitPanel.prepend(createMenuAction('Reward history', 'garage-racer-history', () => openGarageHistory(context, 'outfits')))
  }
}

function syncGarageTabs(context: GarageContext): void {
  const { state, actions, mode, clearHistory, view: { paintTab, collectionTab } } = context
  collectionTab.hidden = !state.paintSnapshot
  paintTab.hidden = !(mode.stockCup || state.paintSnapshot || actions.previewCatalog || shopAvailable(actions, mode))
  if ((paintTab.hidden || (!state.paintSnapshot && isPaintSubpage(state.activeTab))) && state.activeTab !== 'performance' && state.activeTab !== 'outfits' && state.activeTab !== 'reactions') { clearHistory(); state.activeTab = 'performance' }
}

function updateGarage(context: GarageContext): void {
  const { state, frame, mode, changed, remaining, view: { tuning, hero, layout, panel, paintPanel, modeTabs, workspace, collectionPanel, reactionSection }, footer: { confirmation } } = context
  state.equipment.dismiss()
  syncGarageTabs(context)
  const shop = state.shop ? garageShopAppearance(state) : undefined
  const equipped = shop || mode.resultRematch || state.activeTab === 'paint' ? garageEquippedAppearance(state) : undefined
  const shopArt = updateGarageShopArtwork(context, shop, equipped)
  tuning.update(state.selected, state.draft[state.selected], remaining(state.selected))
  const edits = CAR_IDS.filter(changed).length
  updateGarageCollection(context)
  updateGarageReactions(context)
  updateGarageOutfits(context)
  hero.hidden = !mode.resultRematch && !isAppearanceView(state.activeTab)
  frame.overlay.dataset.garageView = state.activeTab
  layout.classList.toggle('garage-layout--racers', state.activeTab === 'outfits')
  layout.classList.toggle('garage-layout--tune', state.activeTab === 'performance')
  panel.hidden = state.activeTab !== 'performance'
  paintPanel.hidden = state.activeTab !== 'paint'
  updateGarageFooter(context, edits)
  modeTabs.hidden = mode.lockCar || state.activeTab === 'shop' || !confirmation.hidden
  context.view.tools.hidden = state.activeTab !== 'paint' || !confirmation.hidden
  if (!confirmation.hidden) { workspace.hidden = collectionPanel.hidden = reactionSection.hidden = true; frame.footer.hidden = true }
  else frame.footer.hidden = state.activeTab === 'shop'
  context.view.shopContent.hidden = state.activeTab !== 'shop'
  if (shop) updateGarageShop(context, { ...shop, stockBody: shop.stockBody || shopArt.stockBody }, shopArt.unavailable)
  if (equipped && state.activeTab === 'paint') updateGaragePaintPanel(context, equipped)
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
  const previous = state.driving && state.shop && garageShopAppearance(state).appearance
  state.paintSnapshot = snapshot
  if (previous && shopArtworkKey(previous) !== shopArtworkKey(garageShopAppearance(state).appearance)) cancelPreviewDrive(state)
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
