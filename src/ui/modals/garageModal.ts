import { createGarageReactionPanel } from '@/ui/components/garageReactionPanel'
import type { ReactionGarageActions } from '@/ui/components/reactionGarageActions'
import { podiumAvatarReveal, seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { awardOutfit, racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { createRacerReveal, createRewardReveal, racerCardWeek } from '@/ui/components/racerReveal'
import { racerArtwork } from '@/presentation/racerArtwork'
import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { playerPerformanceValues } from '@/domain/race/playerTuning'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET,
  PLAYER_STAT_MIN, PLAYER_STAT_MAX, type PlayerAttribute, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { VINTAGE_SKIN_ID, STOCK_VEHICLE_ID } from '@/domain/progression/vehicleSkins'
import { getVehicleBitmap, vehicleBitmapUrl, VINTAGE_BITMAP_URL } from '@/presentation/vehicleBitmapArt'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { getCarPaint, PAINT_COLORS, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { questFeaturedPaintCar, type QuestSnapshot } from '@/application/progression/questService'
import { availableOutfits, defaultOutfit, equippedAvatar, equippedOutfit, podiumOutfit } from '@/domain/progression/outfits'
import { createPaintHistory } from '@/ui/components/paintHistory'
import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { createGaragePaintPanel } from '@/ui/components/garagePaintPanel'
import { element, button, createUiSurface } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'

const labels: Record<PlayerAttribute, string> = {
  speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road',
}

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

export function createGarageModal(initial: PlayerBuilds | undefined, initialCar: CarId,
  actions: { close: () => void; save: (builds: PlayerBuilds, car: CarId) => boolean | undefined; raceAgain?: () => void; paint?: (car: CarId, paint: PaintChoice) => void; convert?: (car: CarId, color: PaintColor) => void; outfit?: (car: CarId, outfitId: string, revealWeek?: number) => void; revealCard?: (week: number) => void; history?: (before?: number, signal?: AbortSignal) => Promise<PaintHistoryPage>; registerCleanup?: (cleanup: () => void) => void; neon?: (color: PaintColor | undefined) => boolean; reactions?: ReactionGarageActions },
  notice: string | null = null, initialPaint?: QuestSnapshot, showCards = false, initialNeon?: PaintColor, rematch: GarageMode = false): HTMLElement {
  const { weeklyPreparation, tuneOnly, saveOnStart, title: modeTitle, subtitle, startLabel, startAction, saveStyle, startStyle } = garageModePresentation(rematch, initialCar)
  const frame = createModalFrame(modeTitle, subtitle, requestBack, 'garage-modal', 'screen')
  let paintSnapshot = initialPaint
  let neonColor = initialNeon
  let activeTab: GarageTab = showCards && !tuneOnly ? 'outfits' : 'performance'
  let history: ReturnType<typeof createPaintHistory> | undefined
  let historyReturn: 'paint' | 'collection' = 'collection'
  function clearHistory(): void { history?.dispose(); history = undefined }
  actions.registerCleanup?.(clearHistory)
  let saved = createPlayerBuilds(initial ?? DEFAULT_PLAYER_BUILDS)
  const draft = { ...saved }
  let selected = initialCar
  const tabs = element('nav', 'garage-car-tabs')
  tabs.setAttribute('aria-label', 'Choose a garage car')
  const choices = new Map<CarId, HTMLButtonElement>()
  const choiceStates = new Map<CarId, HTMLElement>()
  for (const car of CAR_IDS) {
    if (tuneOnly && car !== initialCar) continue
    const choice = button(CAR_SPECS[car].name, 'garage-car-' + car, () => { selected = car; update() }, 'garage-car-choice')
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
  const hero = createUiSurface('section', 'garage-hero', 'artwork')
  const art = element('div', 'garage-art-slot')
  let artKey = ''
  const title = element('h3', 'garage-car-name')
  const role = element('p', 'garage-car-role')
  const description = element('p', 'garage-car-description')
  hero.append(art, title, role, description)
  const panel = createUiSurface('section', 'garage-stat-panel')
  panel.setAttribute('aria-label', 'Player tuning points')
  const heading = element('div', 'garage-budget')
  const count = element('strong', 'garage-budget-count')
  count.setAttribute('aria-live', 'polite')
  const budgetDetails = element('div', 'garage-budget-details')
  const tuneContext = element('span', 'garage-tune-context')
  const budgetHelp = element('span', 'garage-budget-help')
  budgetDetails.append(tuneContext, element('span', 'garage-budget-label', 'Points available'), budgetHelp)
  heading.append(budgetDetails, count)
  panel.append(heading, element('p', 'garage-budget-help', 'Physics parameters · u = simulation unit'))
  const rows = PLAYER_ATTRIBUTES.map(attribute => {
    const row = element('div', 'garage-stat-row')
    const label = element('span', 'garage-stat-label', labels[attribute])
    const value = element('strong', 'garage-stat-value')
    const meter = element('span', 'garage-stat-meter')
    meter.setAttribute('aria-hidden', 'true')
    const segments = Array.from({ length: PLAYER_STAT_MAX }, () => element('span'))
    meter.append(...segments)
    const change = (delta: number) => {
      const next = draft[selected][attribute] + delta
      if (next < PLAYER_STAT_MIN || next > PLAYER_STAT_MAX || (delta > 0 && remaining(selected) === 0)) return
      draft[selected] = { ...draft[selected], [attribute]: next }
      update()
    }
    const minus = createMenuAction('−', 'garage-minus-' + attribute, () => change(-1))
    const plus = createMenuAction('+', 'garage-plus-' + attribute, () => change(1))
    minus.setAttribute('aria-label', 'Decrease ' + labels[attribute])
    plus.setAttribute('aria-label', 'Increase ' + labels[attribute])
    row.append(label, meter, minus, value, plus)
    panel.append(row)
    return { attribute, label, minus, plus, value, segments }
  })
  const tuningDetails = element('details', 'garage-tune-details')
  tuningDetails.append(element('summary', undefined, 'Numeric details'))
  const detailRows = new Map<PlayerAttribute, HTMLElement>()
  for (const attribute of PLAYER_ATTRIBUTES) {
    const detail = element('p', 'garage-tune-detail')
    detailRows.set(attribute, detail)
    tuningDetails.append(detail)
  }
  panel.append(tuningDetails, element('p', 'garage-meter-legend', 'Factory points · added points · removed factory points'))
  const modeTabs = element('nav', 'garage-mode-tabs')
  modeTabs.setAttribute('aria-label', 'Garage customization')
  const performanceTab = createMenuAction('Tune', 'garage-performance-tab', () => setTab('performance'))
  const paintTab = createMenuAction('Appearance', 'garage-paint-tab', () => setTab('paint'))
  const collectionTab = createMenuAction('My paints', 'garage-collection-tab', () => setTab('collection'))
  collectionTab.disabled = !paintSnapshot
  const outfitTab = createMenuAction('Racers', 'garage-outfit-tab', () => setTab('outfits'))
  outfitTab.hidden = false
  const reactionTab = createMenuAction('Reactions', 'garage-reactions-tab', () => setTab('reactions'))
  reactionTab.hidden = !actions.reactions
  modeTabs.append(performanceTab, paintTab, outfitTab)
  if (actions.reactions) { modeTabs.append(reactionTab); modeTabs.classList.add('garage-mode-tabs--reactions') }
  let reactionPanel: ReturnType<typeof createGarageReactionPanel> | undefined
  const reactionSection = element('div', 'garage-reaction-section')
  reactionSection.hidden = true
  frame.header.append(modeTabs)
  const collectionPanel = element('section', 'garage-collection-panel')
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
  const reset = createMenuAction('Reset build', 'garage-reset', () => { draft[selected] = DEFAULT_PLAYER_BUILDS[selected]; update() })
  reset.setAttribute('aria-label', 'Reset selected car')
  const status = element('p', 'garage-save-status')
  status.setAttribute('role', 'status')
  let retrySaveRequired = false
  const save = createMenuAction('Save', 'garage-save', () => { saveDraft() }, saveStyle)
  const raceAgain = createMenuAction(startLabel, startAction, () => {
    if ((CAR_IDS.some(changed) || retrySaveRequired) && (!saveOnStart || !saveDraft())) return
    actions.raceAgain?.()
  }, startStyle)
  const confirmation = createUiSurface('section', 'garage-leave-confirmation')
  confirmation.hidden = true
  const keep = createMenuAction('Keep editing', 'garage-keep-editing', cancelBack)
  confirmation.append(element('h3', undefined, 'Unsaved tuning changes'),
    element('p', 'modal-subtitle', 'Save your changes or discard them before leaving.'),
    keep,
    createMenuAction('Discard changes', 'garage-discard', actions.close),
    createMenuAction('Save and leave', 'garage-save-leave', () => { if (saveDraft()) actions.close() }, 'primary'))
  frame.body.prepend(confirmation)
  frame.footer.append(status, reset, save, raceAgain)

  function saveDraft(): boolean {
    const builds = createPlayerBuilds(draft)
    if (actions.save(builds, selected) === false) {
      retrySaveRequired = saveOnStart
      return false
    }
    retrySaveRequired = false
    saved = builds
    update()
    return true
  }
  function cancelBack(): void {
    confirmation.hidden = true
    update()
    frame.header.querySelector<HTMLButtonElement>('.modal-back')?.focus()
  }
  function requestBack(): void {
    if (!confirmation.hidden) { cancelBack(); return }
    if (activeTab === 'history') { setTab(historyReturn); return }
    if (activeTab === 'collection') { setTab('paint'); return }
    if (!CAR_IDS.some(changed)) { actions.close(); return }
    confirmation.hidden = false
    update()
    keep.focus()
  }
  function changed(car: CarId): boolean {
    return PLAYER_ATTRIBUTES.some(attribute => draft[car][attribute] !== saved[car][attribute])
  }
  function setTab(tab: GarageTab): void {
    if (tuneOnly && tab !== 'performance') return
    if (tab !== 'history') clearHistory()
    activeTab = tab
    update()
  }
  function openHistory(from: 'paint' | 'collection'): void {
    historyReturn = from
    setTab('history')
  }
  function appendNeonChoices(): void {
    if (actions.neon) {
      const heading = element('strong', 'garage-neon-heading', 'Neon color')
      const hint = element('p', 'garage-neon-hint', 'Rare & super rare · Saved automatically')
      const grid = element('div', 'garage-neon-grid')
      grid.setAttribute('role', 'group')
      grid.setAttribute('aria-label', 'Neon color')
      const colors: readonly (PaintColor | undefined)[] = [undefined, 'lime', 'cyan', 'blue', 'violet', 'magenta', 'red', 'orange', 'yellow', 'green', 'white']
      for (const color of colors) {
        const name = color ? PAINT_COLORS[color].label : 'Auto'
        const choice = createMenuAction(name, `garage-neon-${color ?? 'auto'}`, () => {
          if (color === neonColor || !actions.neon?.(color)) return
          neonColor = color
          updatePaintPanel()
          status.textContent = 'Neon saved'
        })
        choice.setAttribute('aria-label', name + ' neon')
        choice.classList.add('garage-neon-choice')
        choice.setAttribute('aria-pressed', String(color === neonColor))
        choice.style.setProperty('--neon-color', color ? PAINT_COLORS[color].swatch : '#d3e3f1')
        grid.append(choice)
      }
      const neon = createUiSurface('section', 'garage-neon-section', 'dense')
      neon.append(heading, hint, grid)
      paintContent.append(neon)
    }
  }
  function prependVintageSkin(): void {
    if (selected === 'yellow') {
      const skin = paintSnapshot?.vintageSkin
      const section = element('div', 'garage-paint-choices garage-skin-section')
      const heading = element('div', 'garage-paint-heading')
      heading.append(element('strong', undefined, 'Vehicle skins'), element('span', 'garage-paint-wallet', 'Vintage Cup exclusive'))
      const image = element('img', 'garage-skin-preview')
      image.src = VINTAGE_BITMAP_URL
      image.alt = ''
      image.draggable = false
      const control = createMenuAction('', 'garage-vintage-skin', () => actions.outfit?.('yellow', skin === 'equipped' ? STOCK_VEHICLE_ID : VINTAGE_SKIN_ID))
      control.classList.add('garage-skin-choice')
      control.setAttribute('aria-pressed', String(skin === 'equipped'))
      control.append(image, element('strong', undefined, 'Vintage 1920'),
        element('span', 'garage-skin-state', skin === 'equipped' ? 'Equipped · Tap to restore stock' : skin === 'owned' ? 'Equip' : 'Locked · Vintage Cup top 3'))
      control.disabled = !skin || !actions.outfit || Boolean(paintSnapshot?.readOnly || paintSnapshot?.unavailable)
      const grid = element('div', 'garage-paint-grid')
      grid.append(control)
      section.append(heading, grid)
      paintContent.prepend(section)
    }
  }
  function updatePaintPanel(): void {
    const focused = document.activeElement
    const action = focused instanceof HTMLElement && paintContent.contains(focused) ? focused.dataset.action : undefined
    const historyAction = actions.history && paintSnapshot && !paintSnapshot.unavailable
      ? createMenuAction('History', 'garage-appearance-history', () => openHistory('paint')) : undefined
    historyAction?.setAttribute('aria-label', 'Transaction history')
    paintContent.replaceChildren(createGaragePaintPanel(selected, paintSnapshot, actions.paint, collectionTab, historyAction))
    appendNeonChoices()
    prependVintageSkin()
    if (action) {
      const replacement = [...paintContent.querySelectorAll<HTMLButtonElement>('button')].find(control => control.dataset.action === action)
      if (replacement && !replacement.disabled) replacement.focus({ preventScroll: true })
      else paintTab.focus({ preventScroll: true })
    }
  }
  function remaining(car: CarId): number {
    return PLAYER_STAT_BUDGET - PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + draft[car][attribute], 0)
  }
  function canEquipAvatar(outfitId: string): boolean {
    return Boolean(actions.outfit && paintSnapshot?.ownedOutfits?.includes(outfitId) &&
      !paintSnapshot.readOnly && !paintSnapshot.unavailable &&
      equippedAvatar(paintSnapshot.equippedOutfits, paintSnapshot.ownedOutfits ?? [])?.outfitId !== outfitId)
  }

  function avatarInspectAction(reward: Extract<RewardReveal, { kind: 'avatar' }>): string {
    return reward.artwork === 'podium' ? 'garage-reveal-avatar-' + reward.car :
      'garage-reveal-seasonal-' + reward.outfitId
  }

  function openAvatarReward(reward: Extract<RewardReveal, { kind: 'avatar' }>, triggerAction: string): void {
    if (!paintSnapshot?.ownedOutfits?.includes(reward.outfitId) || selected !== reward.car) return
    const reveal = createRewardReveal(reward, () => {
      update()
      Array.from(outfitPanel.querySelectorAll<HTMLButtonElement>('button')).find(button => button.dataset.action === triggerAction)?.focus()
    }, canEquipAvatar(reward.outfitId) ? () => {
      if (canEquipAvatar(reward.outfitId) && selected === reward.car) actions.outfit?.(reward.car, reward.outfitId)
      update()
    } : undefined)
    reveal.dataset.avatarOutfit = reward.outfitId
    outfitPanel.replaceChildren(reveal)
    reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus()
  }

  function isPaintSubpage(): boolean { return activeTab === 'collection' || activeTab === 'history' }

  function updateCollectionTabs(): void {
    performanceTab.setAttribute('aria-pressed', String(activeTab === 'performance'))
    paintTab.setAttribute('aria-pressed', String(activeTab === 'paint' || isPaintSubpage()))
    collectionTab.setAttribute('aria-pressed', String(isPaintSubpage()))
    collectionTab.disabled = !paintSnapshot || Boolean(paintSnapshot.unavailable)
    workspace.hidden = layout.hidden = isPaintSubpage() || activeTab === 'reactions'
    tabs.hidden = tuneOnly || workspace.hidden
    collectionPanel.hidden = !isPaintSubpage()
    if (activeTab === 'collection' && paintSnapshot) {
      collectionPanel.replaceChildren(paintSnapshot.unavailable
        ? element('p', 'modal-subtitle', paintSnapshot.error ?? 'Cloud inventory unavailable.')
        : createPaintCollection(paintSnapshot.ledger, paintSnapshot.readOnly ? undefined : actions.convert, questFeaturedPaintCar(paintSnapshot)))
      const toolbar = element('nav', 'garage-collection-toolbar')
      toolbar.setAttribute('aria-label', 'Paint collection navigation')
      toolbar.append(createMenuAction('‹ Appearance', 'garage-collection-back', () => { setTab('paint'); collectionTab.focus() }))
      if (actions.history && !paintSnapshot.unavailable) toolbar.append(createMenuAction('History', 'garage-paint-history', () => openHistory('collection')))
      toolbar.querySelector('[data-action="garage-paint-history"]')?.setAttribute('aria-label', 'Transaction history')
      collectionPanel.prepend(toolbar)
    } else if (activeTab === 'history' && actions.history && paintSnapshot && !history) {
      history = createPaintHistory(actions.history, () => setTab(historyReturn),
        historyReturn === 'paint' ? 'Back to appearance' : 'Back to collection')
      collectionPanel.replaceChildren(history.root)
    }
  }

  function updateReactionPanel(): void {
    reactionTab.setAttribute('aria-pressed', String(activeTab === 'reactions'))
    reactionSection.hidden = activeTab !== 'reactions'
    if (activeTab === 'reactions' && actions.reactions) {
      if (!reactionPanel) { reactionPanel = createGarageReactionPanel(actions.reactions); reactionSection.append(reactionPanel.root) }
      else reactionPanel.refresh()
    }
  }

  function updateFooter(edits: number): void {
    reset.hidden = save.hidden = activeTab !== 'performance'
    save.disabled = edits === 0
    raceAgain.hidden = !rematch || isPaintSubpage() || activeTab === 'reactions'
    raceAgain.disabled = !saveOnStart && edits > 0
    if (saveOnStart) raceAgain.textContent = edits || retrySaveRequired
      ? weeklyPreparation ? 'Save & start Weekly Cup' : 'Save & retry'
      : startLabel
    status.textContent = edits ? 'Unsaved tuning changes' : activeTab === 'performance' ? 'All changes saved' :
      activeTab === 'reactions' ? '' : paintSnapshot?.error ?? (paintSnapshot?.readOnly || !paintSnapshot ? 'Cosmetics unavailable' : 'Cosmetics save automatically')
  }

  function update(): void {
    paintTab.hidden = collectionTab.hidden = !paintSnapshot
    if (!paintSnapshot && activeTab !== 'performance' && activeTab !== 'outfits' && activeTab !== 'reactions') { clearHistory(); activeTab = 'performance' }
    function updateVehicleArtwork(): void {
    const spec = CAR_SPECS[selected]
    const equipped = getCarPaint(paintSnapshot?.ledger.paintGarage, selected).equipped
    const color = equipped === 'factory' ? spec.color : PAINT_COLORS[equipped].swatch
    frame.overlay.style.setProperty('--garage-accent', spec.color)
    hero.style.setProperty('--garage-accent', color)
    const vintage = selected === 'yellow' && paintSnapshot?.vintageSkin === 'equipped'
    const key = selected + ':' + equipped + ':' + vintage
    if (activeTab !== 'paint') {
      artKey = ''
      art.replaceChildren()
    } else if (artKey !== key) {
      artKey = key
      const bitmap = getVehicleBitmap(selected)
      const preview = !vintage && bitmap && equipped !== 'factory' ? createPaintedVehicleBitmap(bitmap, selected, equipped) : element('img')
      preview.classList.add('garage-car-art')
      if (preview instanceof HTMLImageElement) {
        preview.src = vehicleBitmapUrl(selected, vintage)
        preview.alt = vintage ? 'Vintage 1920' : spec.name
        preview.draggable = false
      } else {
        preview.setAttribute('role', 'img')
        preview.setAttribute('aria-label', spec.name + ' in ' + equipped)
      }
      art.replaceChildren(preview)
    }
    title.textContent = vintage ? 'Vintage 1920' : spec.name
    role.textContent = spec.role
    description.textContent = spec.description
    tuneContext.textContent = spec.name + ' · ' + spec.role
    for (const [car, choice] of choices) {
      choice.setAttribute('aria-pressed', String(car === selected))
      const free = remaining(car)
      const indicator = choiceStates.get(car)
      if (indicator) indicator.textContent = free > 0 ? `+${free} free` : changed(car) ? 'Edited' : ''
      choice.dataset.draftState = changed(car) ? 'edited' : 'ready'
      choice.setAttribute('aria-label', `${CAR_SPECS[car].name}, ${free > 0 ? `${free} points available` : changed(car) ? 'edited' : 'ready'}`)
    }
    }
    updateVehicleArtwork()
    function updateStatRows(): void {
    const available = remaining(selected)
    count.textContent = String(available)
    count.setAttribute('aria-label', `${available} of ${PLAYER_STAT_BUDGET} points available`)
    budgetHelp.textContent = available > 0 ? 'Spend or keep your remaining points.' : 'Remove a point to redistribute it.'
    count.dataset.available = String(available > 0)
    const stats = playerPerformanceValues(selected, draft[selected])
    const readouts = {
      speed: `${Math.round(stats.speed)} u/s`,
      acceleration: `${Math.round(stats.acceleration * 10) / 10} u/s²`,
      handling: stats.handling.toFixed(2),
      braking: stats.braking.toFixed(2),
      offroad: `${Math.round(stats.offroad)} u/s`,
    }
    const factoryStats = playerPerformanceValues(selected, DEFAULT_PLAYER_BUILDS[selected])
    const factoryReadouts = {
      speed: `${Math.round(factoryStats.speed)} u/s`,
      acceleration: `${Math.round(factoryStats.acceleration * 10) / 10} u/s²`,
      handling: factoryStats.handling.toFixed(2),
      braking: factoryStats.braking.toFixed(2),
      offroad: `${Math.round(factoryStats.offroad)} u/s`,
    }
    for (const { attribute, label, minus, plus, value, segments } of rows) {
      label.textContent = labels[attribute]
      const detail = detailRows.get(attribute)
      if (detail) detail.textContent = `${labels[attribute]} · Factory ${factoryReadouts[attribute]} · Current ${readouts[attribute]}`
      const points = draft[selected][attribute]
      const factory = DEFAULT_PLAYER_BUILDS[selected][attribute]
      value.textContent = String(points)
      value.setAttribute('aria-label', labels[attribute] + ': ' + points + ' of ' + PLAYER_STAT_MAX + ', factory ' + factory)
      minus.disabled = points <= PLAYER_STAT_MIN
      plus.disabled = points >= PLAYER_STAT_MAX || available <= 0
      for (const [index, segment] of segments.entries()) {
        segment.classList.toggle('filled', index < points && index < factory)
        segment.classList.toggle('added', index >= factory && index < points)
        segment.classList.toggle('removed', index >= points && index < factory)
      }
    }
    }
    updateStatRows()
    const edits = CAR_IDS.filter(changed).length
    updateCollectionTabs()
    updateReactionPanel()
    outfitTab.hidden = false
    outfitTab.setAttribute('aria-pressed', String(activeTab === 'outfits'))
    outfitPanel.hidden = activeTab !== 'outfits'
    function updateOutfitCollection(): void {
      const spec = CAR_SPECS[selected]
    if (activeTab === 'outfits') {
      const awards = paintSnapshot?.racerCards ?? []
      const selectedAwards = awards.filter(award => award.car === selected)
      const unopened = selectedAwards.filter(award => !award.revealed).sort((a, b) => a.week - b.week)
      const groups = new Map<string, RacerCardAward[]>()
      for (const award of selectedAwards) {
        const id = awardOutfit(award)
        const history = groups.get(id) ?? []
        history.push(award)
        groups.set(id, history)
      }
      function openCard(award: RacerCardAward, trigger: HTMLButtonElement): void {
        const id = awardOutfit(award)
        const finish = () => {
          update()
          outfitPanel.querySelector<HTMLButtonElement>('[data-action="' + trigger.dataset.action + '"]')?.focus()
          if (!award.revealed) actions.revealCard?.(award.week)
        }
        const canEquip = actions.outfit && !paintSnapshot?.readOnly && !paintSnapshot?.unavailable &&
          equippedOutfit(paintSnapshot?.equippedOutfits, award.car, paintSnapshot?.ownedOutfits ?? []) !== id
        const reveal = createRacerReveal(award.car, finish, award, canEquip ? () => {
          if (!paintSnapshot?.readOnly && !paintSnapshot?.unavailable) actions.outfit?.(award.car, id, award.revealed ? undefined : award.week)
          update()
        } : undefined)
        outfitPanel.replaceChildren(reveal)
        reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus()
      }

      const owned = paintSnapshot?.ownedOutfits ?? []
      const podium = podiumOutfit(selected)
      const current = equippedOutfit(paintSnapshot?.equippedOutfits, selected, owned)
      const activeAvatar = equippedAvatar(paintSnapshot?.equippedOutfits, owned)
      function createPodiumCard(): HTMLElement {
        const unlocked = owned.includes(podium)
        const card = createUiSurface('section', 'garage-racer-card', 'artwork')
        card.dataset.car = selected
        card.dataset.locked = String(!unlocked)
        card.dataset.equipped = String(current === podium)
        card.dataset.compact = String(groups.size > 0)
        const portrait = element('img', 'garage-racer-art racer-preview')
        portrait.src = racerArtwork(selected)
        portrait.alt = spec.name + (unlocked ? ' podium racer' : ' locked podium racer preview')
        portrait.draggable = false
        const details = element('div', 'garage-racer-details')
        details.append(element('span', 'garage-racer-rarity', 'Legendary · Podium exclusive'),
          element('h3', '', spec.name + ' podium avatar'),
          element('p', 'garage-racer-status', current === podium ? '✓ Equipped' : unlocked ? 'Owned' : 'Worldwide Weekly Cup top 3'))
        if (current === podium) details.append(element('span', 'garage-equipped-badge', 'Equipped'))
        const equip = createMenuAction(current === podium ? 'Equipped' : unlocked ? 'Equip racer' : 'Locked', 'garage-outfit-' + podium, () => actions.outfit?.(selected, podium))
        equip.disabled = !unlocked || current === podium || !actions.outfit || Boolean(paintSnapshot?.readOnly || paintSnapshot?.unavailable)
        equip.setAttribute('aria-pressed', String(current === podium))
        if (current !== podium) details.append(equip)
        const inspectAvatar = createMenuAction('View avatar', 'garage-reveal-avatar-' + selected, () => {
          const reward = podiumAvatarReveal(selected, true)
          if (reward.kind === 'avatar') openAvatarReward(reward, 'garage-reveal-avatar-' + selected)
        })
        if (unlocked) details.append(inspectAvatar)
        card.append(portrait, details)
        return card
      }
      let accountAvatar: HTMLElement | undefined
      function renderCollectionHeader(): void {
        const collectionHeader = element('header', 'garage-racer-heading')
        const activeAward = awards.find(award => awardOutfit(award) === activeAvatar?.outfitId)
        const activeSeasonal = paintSnapshot?.avatarRewards?.find(reward => reward.outfitId === activeAvatar?.outfitId)
        const activeLabel = activeAward ? racerCardRarity(activeAward.rank, activeAward.entrants) + ' card' : activeSeasonal?.label ?? 'avatar'
        accountAvatar = createUiSurface('section', 'garage-equipped-avatar', 'dense')
        accountAvatar.setAttribute('aria-label', 'Account avatar')
        if (activeAvatar) {
          const portrait = element('img', 'garage-equipped-avatar-art')
          portrait.src = racerArtwork(activeAvatar.car, activeAward ? racerCardRarity(activeAward.rank, activeAward.entrants) : undefined)
          portrait.alt = ''
          portrait.draggable = false
          const clearAvatar = createMenuAction('Clear avatar', 'garage-clear-avatar', () => actions.outfit?.(activeAvatar.car, defaultOutfit(activeAvatar.car)))
          clearAvatar.disabled = !actions.outfit || Boolean(paintSnapshot?.readOnly || paintSnapshot?.unavailable)
          clearAvatar.classList.add('garage-avatar-clear')
          accountAvatar.append(element('h4', 'garage-equipped-avatar-title', 'Account avatar'), portrait,
            element('p', 'garage-racer-status', `Equipped account avatar · ${CAR_SPECS[activeAvatar.car].name} ${activeLabel}`),
            clearAvatar)
        } else accountAvatar.append(element('h4', 'garage-equipped-avatar-title', 'Account avatar'),
          element('p', 'garage-racer-status', 'No avatar equipped'))
        collectionHeader.append(element('h3', '', spec.name + ' racer collection'))
        outfitPanel.replaceChildren(collectionHeader)
      }
      renderCollectionHeader()
      if (unopened[0]) {
        const next = unopened[0]
        const reveal = createMenuAction('Reveal new card · ' + unopened.length, 'garage-reveal-racer', () => openCard(next, reveal), 'primary')
        outfitPanel.append(reveal)
      }
      function appendCardCollection(): void {
        const collection = createUiSurface('section', 'racer-collection', 'artwork')
        collection.append(element('h3', 'garage-racer-section-title', 'Season 1 · World Cup cards'))
      if (groups.size) {
        for (const [id, history] of groups) {
          history.sort((a, b) => a.rank - b.rank || b.week - a.week)
          const best = history[0]
          if (!best) continue
          const rarity = racerCardRarity(best.rank, best.entrants)
          const inspect = createMenuAction(best.revealed ? 'View card' : 'Reveal card', 'garage-inspect-' + id, () => openCard(best, inspect))
          inspect.setAttribute('aria-label', (best.revealed ? 'View ' : 'Reveal ') + rarity + ' card, World #' + best.rank)
          const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
          const mini = element('img', 'racer-collection-art')
          mini.alt = ''
          mini.loading = 'lazy'
          mini.src = racerArtwork(best.car, rarity)
          tile.dataset.rarity = rarity
          tile.dataset.equipped = String(current === id)
          const metadata = element('div', 'racer-collection-metadata')
          if (current === id) metadata.append(element('span', 'garage-equipped-badge', 'Equipped'))
          metadata.append(element('span', 'racer-collection-rarity', rarity),
            element('strong', 'racer-collection-rank', 'World #' + best.rank),
            element('span', 'garage-racer-status', 'Collected'))
          tile.append(mini, metadata, inspect)
          const log = element('details')
          log.append(element('summary', undefined, 'Cup history · ' + history.length))
          const list = element('ul')
          for (const award of history) list.append(element('li', undefined, 'World #' + award.rank + ' · ' + racerCardWeek(award.week)))
          log.append(list)
          tile.append(log)
          collection.append(tile)
        }
      } else {
        collection.append(element('p', 'garage-racer-status', 'Cards earned in Weekly Cup events appear here.'))
      }
      outfitPanel.append(collection)
      }
      appendCardCollection()
      outfitPanel.append(element('h3', 'garage-racer-section-title', 'Podium avatar'), createPodiumCard())
      function appendOtherOutfits(): void {
      for (const outfitId of availableOutfits(selected, owned).filter(id => id !== podium && id !== defaultOutfit(selected) && !groups.has(id))) {
        const equipped = current === outfitId
        const avatar = paintSnapshot?.avatarRewards?.find(reward => reward.outfitId === outfitId)
        const label = avatar?.label ?? outfitId.split(':')[1]
        if (label === undefined) throw new Error(`Invalid outfit ID: ${outfitId}`)
        const action = createMenuAction(label + (equipped ? ' · Equipped' : ' · Equip'), 'garage-outfit-' + outfitId, () => actions.outfit?.(selected, outfitId))
        action.disabled = equipped || !actions.outfit || Boolean(paintSnapshot?.readOnly || paintSnapshot?.unavailable)
        action.setAttribute('aria-pressed', String(equipped))
        outfitPanel.append(action)
        if (avatar) {
          const inspect = createMenuAction('View ' + avatar.label + ' · ' + avatar.rarity, 'garage-reveal-seasonal-' + outfitId, () => {
            const reward = seasonalAvatarReveal(avatar, true)
            if (reward.kind === 'avatar') openAvatarReward(reward, 'garage-reveal-seasonal-' + outfitId)
          })
          outfitPanel.append(inspect)
        }
      }
      }
      appendOtherOutfits()
      if (accountAvatar) outfitPanel.append(accountAvatar)
    }
    }
    updateOutfitCollection()
    hero.hidden = activeTab !== 'paint'
    frame.overlay.dataset.garageView = activeTab
    layout.classList.toggle('garage-layout--racers', activeTab === 'outfits')
    layout.classList.toggle('garage-layout--tune', activeTab === 'performance')
    panel.hidden = activeTab !== 'performance'
    paintPanel.hidden = activeTab !== 'paint'
    updateFooter(edits)
    modeTabs.hidden = tuneOnly || !confirmation.hidden
    if (!confirmation.hidden) { workspace.hidden = collectionPanel.hidden = reactionSection.hidden = true; frame.footer.hidden = true }
    else frame.footer.hidden = false
    if (activeTab === 'paint') updatePaintPanel()
  }
  refreshers.set(frame.overlay, (snapshot, nextNotice) => {
    const podium = podiumOutfit(selected)
    const newlyOwned = (id: string) => paintSnapshot !== undefined &&
      !paintSnapshot.ownedOutfits?.includes(id) && Boolean(snapshot?.ownedOutfits?.includes(id))
    const newAvatar = activeTab === 'outfits' && snapshot?.avatarRewards?.find(reward =>
      reward.outfitId.startsWith(selected + ':') && newlyOwned(reward.outfitId))
    const newPodium = activeTab === 'outfits' && newlyOwned(podium)
    const reward = newPodium ? podiumAvatarReveal(selected, false) :
      newAvatar ? seasonalAvatarReveal(newAvatar, false) : undefined
    paintSnapshot = snapshot
    error.textContent = nextNotice ?? ''
    error.hidden = !nextNotice || nextNotice === 'Garage builds saved.'
    const active = outfitPanel.querySelector<HTMLElement>('[data-avatar-outfit]')
    const activeId = active?.dataset.avatarOutfit
    if (activeTab === 'outfits' && activeId && snapshot?.ownedOutfits?.includes(activeId)) {
      const equip = active?.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
      if (equip) equip.disabled = !canEquipAvatar(activeId)
      return
    }
    update()
    if (reward?.kind === 'avatar') openAvatarReward(reward, avatarInspectAction(reward))
  })
  update()
  return frame.overlay
}
