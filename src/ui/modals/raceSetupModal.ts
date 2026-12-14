import { createMapMastery, trackMastery } from '@/ui/components/masteryStars'
import { courseIdentity } from '@/application/race/raceRecords'
import { createFriendChallengeModal } from './friendChallengeModal'
import { MAX_RACE_LAPS, RACE_LAP_COUNTS, stepRaceLaps } from '@/domain/race/raceLaps'
import { DEFAULT_WEATHER, type WeatherId } from '@/domain/race/weather'
import { createWeatherToggle, updateWeatherToggle } from '@/ui/components/weatherToggle'
import { featureLabCatalog } from '@/domain/progression/featureLab'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { CAR_IDS, type LightingMode } from '@/domain/model'
import { CAR_SPECS, DIFFICULTY_SPECS } from '@/domain/config'
import type { GhostAvailability, GhostSetup } from '@/application/race/ghostReplay'
import type { AppSnapshot } from '@/application/appState'
import { populateRacePreparation } from '@/ui/components/racePreparationLayout'
import { createCarPicker } from '@/ui/components/carPicker'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { appendGhostIndicator } from '@/ui/components/ghostIndicator'
import { createLightingToggle, updateLightingToggle } from '@/ui/components/lightingToggle'
import { formatRaceTime } from '@/ui/format'
import { BOOST_PRACTICE_AVAILABLE } from '@/application/race/boostPracticeConfig'
import { getCarPaint } from '@/domain/progression/carPaint'

type Actions = {
  readonly close: () => void
  readonly preferences: (preferences: AppSnapshot['preferences']) => void
  readonly lighting: (lighting: LightingMode) => void
  readonly weather?: (weather: WeatherId) => void
  readonly start: () => void
  readonly startRanked?: (() => void) | undefined
  readonly options: () => void
  readonly garage?: () => void
  readonly masteryEligible?: boolean
  readonly previewSkin?: (id: VehicleSkinId) => void
}

type Update = (state: AppSnapshot, availability: GhostAvailability | number | null, flyover?: HTMLElement, setups?: readonly GhostSetup[]) => void
const updates = new WeakMap<HTMLElement, Update>()

function resolvedRaceMode(preferred: AppSnapshot['preferences']['raceMode'], openRoute: boolean, ghostAvailable: boolean): NonNullable<AppSnapshot['preferences']['raceMode']> {
  if (preferred === 'boost-practice' && !BOOST_PRACTICE_AVAILABLE) return 'normal'
  if (preferred === 'ghost' && !ghostAvailable) return openRoute ? 'time-trial' : 'normal'
  if (preferred === 'time-trial' && !openRoute) return 'normal'
  return preferred ?? 'normal'
}

function describeRaceMode({ raceMode, creatorChallenge, ghost, ghostAvailable, ghostTime, openRoute }: {
  raceMode: NonNullable<AppSnapshot['preferences']['raceMode']>
  creatorChallenge: NonNullable<AppSnapshot['currentTrack']>['creatorChallenge']
  ghost: Exclude<GhostAvailability, number> | { kind: 'exact'; time: number }
  ghostAvailable: boolean
  ghostTime: number | null
  openRoute: boolean
}): string {
  if (raceMode === 'boost-practice') return 'Solo, unranked Arcade run. Tap and release BRAKE while turning at speed to drift and charge boost.'
  if (creatorChallenge && ghost.kind === 'exact') return `Creator challenge: ${formatRaceTime(creatorChallenge.time)} · ${CAR_SPECS[creatorChallenge.car].name} · ${creatorChallenge.laps} ${creatorChallenge.laps === 1 ? 'lap' : 'laps'}. Ghost Race is solo against this replay; your selected car can differ.`
  if (creatorChallenge && ghost.kind === 'different-setup') return `Creator target: ${formatRaceTime(creatorChallenge.time)} · ${CAR_SPECS[creatorChallenge.car].name} · ${creatorChallenge.laps} ${creatorChallenge.laps === 1 ? 'lap' : 'laps'}. Choose Ghost Race to apply the target laps and race this replay.`
  if (ghostAvailable) return `Best ghost: ${formatRaceTime(ghostTime ?? 0)}. Ghost Race is you against your replay; ${openRoute ? 'Race AI' : 'Normal Race'} has AI opponents.`
  if (ghost.kind === 'different-setup') return `Saved ghost: ${CAR_SPECS[ghost.setup.car].name} · ${openRoute ? 'single run' : `${ghost.setup.laps} ${ghost.setup.laps === 1 ? 'lap' : 'laps'}`}.`
  return 'Finish a race on this layout to save a ghost.'
}

function syncCarIndicators(choice: HTMLButtonElement, next: HTMLButtonElement): void {
  for (const selector of ['.car-choice-paint', '.setup-ghost-indicator', '.setup-mastery-indicator']) {
    choice.querySelector(selector)?.remove()
    const marker = next.querySelector(selector)
    if (marker) choice.append(marker)
  }
  for (const attribute of ['aria-label', 'aria-description', 'title']) {
    const value = next.getAttribute(attribute)
    if (value === null) choice.removeAttribute(attribute)
    else choice.setAttribute(attribute, value)
  }
}

function cycleControl(action: string, activate: () => void): HTMLButtonElement {
  const control = button('', action, activate, 'setup-choice setup-cycle')
  const value = element('span', 'setup-cycle-value')
  const arrow = element('span', 'setup-cycle-arrow', '↻')
  arrow.setAttribute('aria-hidden', 'true')
  control.append(value, arrow)
  return control
}

function paintCycle(control: HTMLButtonElement, label: string, title: string, next: string | undefined): void {
  const value = control.querySelector<HTMLElement>('.setup-cycle-value')
  if (value && value.textContent !== label) {
    const hadValue = Boolean(value.textContent)
    value.textContent = label
    if (hadValue && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      for (const animation of value.getAnimations?.() ?? []) animation.cancel()
      value.animate?.([{ opacity: .45, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 180, easing: 'ease-out' })
    }
  }
  control.disabled = next === undefined
  control.setAttribute('aria-label', `${title}: ${label}${next ? `. Next: ${next}` : ''}`)
}

export function createRaceSetupModal(
  initial: AppSnapshot,
  actions: Actions,
  availability: GhostAvailability | number | null = null,
  { flyover, availableSetups, existing }: {
    flyover?: HTMLElement | undefined
    availableSetups?: (readonly GhostSetup[]) | undefined
    existing?: HTMLElement | undefined
  } = {},
): HTMLElement {
  if (initial.currentTrack?.inboxChallengeOrigin && initial.currentTrack.creatorChallenge) {
    return createFriendChallengeModal(initial.currentTrack, actions, flyover, existing)
  }
  return createSoloRaceSetupModal(initial, actions, availability, { flyover, availableSetups, existing })
}

function addGarageShortcut(body: HTMLElement, garage: Actions['garage']): void {
  if (!garage) return
  const heading = body.querySelector('.race-preparation-picker > .setup-label')
  if (!heading) return
  const pickerHeader = element('div', 'setup-car-heading')
  heading.replaceWith(pickerHeader)
  pickerHeader.append(heading, button('Garage', 'setup-garage', garage, 'button garage-setup-link'))
}

function createSoloRaceSetupModal(
  initial: AppSnapshot,
  actions: Actions,
  availability: GhostAvailability | number | null = null,
  { flyover, availableSetups, existing }: {
    flyover?: HTMLElement | undefined
    availableSetups?: (readonly GhostSetup[]) | undefined
    existing?: HTMLElement | undefined
  } = {},
): HTMLElement {
  const updateExisting = existing && updates.get(existing)
  if (existing && updateExisting) {
    updateExisting(initial, availability, flyover, availableSetups)
    return existing
  }
  let state = initial
  const frame = createModalFrame('Race setup', state.currentTrack?.name ?? 'Selected track', actions.close,
    'race-setup-modal race-preparation-modal')
  const options = button('⚙', 'setup-options', actions.options, 'button tf-menu-icon-action setup-options-link')
  options.setAttribute('aria-label', 'Options')
  frame.header.append(options)
  const read = () => state
  const lightingControls = createSetupLighting(state, actions)
  const modeControls = createSetupMode(actions, read)
  const lapControls = createSetupLaps(actions, read)
  const selectCar = (car: AppSnapshot['preferences']['car']) => actions.preferences({ ...state.preferences, car })
  populateSoloPreparation(frame, state, actions, { mode: modeControls.mode, lapSection: lapControls.lapSection, lightingSection: lightingControls.lightingSection, selectCar, flyover })
  const start = button('Start Race', 'setup-start', actions.start, 'button button-primary')
  frame.footer.append(start)
  const syncRankedEntry = createRankedEntry(frame, actions, read, start)
  const syncFeatureLab = createSetupFeatureLab(frame, actions, read)
  const updateMastery = createSetupMasteryUpdater(actions)
  const updateCarPicker = createSetupCarPickerUpdater(frame, selectCar)
  const update: Update = (snapshot, availability, preview, availableSetups) => {
    state = snapshot
    syncFeatureLab()
    syncRankedEntry()
    const modeState = modeControls.updateMode(state, availability)
    const savedSetups = lapControls.updateLaps(state, modeState, availableSetups)
    updateSetupPreview(frame, state, lightingControls, modeState.openRoute, preview)
    updateMastery(state, modeState.raceMode, preview)
    updateCarPicker(state, savedSetups)
    updateSetupStartLabel(start, modeState.raceMode)
  }
  updates.set(frame.overlay, update)
  update(initial, availability, flyover, availableSetups)
  return frame.overlay
}

type SetupFrame = ReturnType<typeof createModalFrame>
type RaceModeState = ReturnType<ReturnType<typeof createSetupMode>['updateMode']>

function createSetupLighting(state: AppSnapshot, actions: Actions) {
  const lightingSection = createUiSurface('section', 'setup-section setup-lighting-section', 'artwork')
  lightingSection.append(element('h3', 'setup-label', 'Lighting'))
  const lightingToggle = createLightingToggle(state.raceLighting ?? state.currentTrack?.lighting ?? 'day', actions.lighting)
  const weatherToggle = actions.weather ? createWeatherToggle(state.raceWeather ?? DEFAULT_WEATHER, actions.weather) : undefined
  const lightingRow = element('div', 'setup-lighting-weather-row')
  lightingRow.append(lightingToggle)
  if (weatherToggle) {
    const heading = lightingSection.querySelector('h3')
    if (heading) heading.textContent = 'Lighting & Weather'
    lightingRow.append(weatherToggle)
  }
  lightingSection.append(lightingRow)

  return { lightingSection, lightingToggle, weatherToggle }
}

function createSetupMode(actions: Actions, read: () => AppSnapshot) {
  let nextMode: (() => void) | undefined
  const mode = createUiSurface('section', 'setup-section', 'dense')
  mode.append(element('h3', 'setup-label', 'Race Mode'))
  const modeButton = cycleControl('mode-cycle', () => nextMode?.())
  const description = element('p', 'modal-subtitle')
  description.id = 'ghost-availability'
  modeButton.setAttribute('aria-describedby', description.id)
  mode.append(modeButton, description)

  function updateMode(state: AppSnapshot, availability: GhostAvailability | number | null) {
  const ghost = typeof availability === 'number' ? { kind: 'exact' as const, time: availability } : availability ?? { kind: 'none' as const }
  const ghostTime = ghost.kind === 'exact' ? ghost.time : null
  const ghostAvailable = ghostTime !== null && Number.isFinite(ghostTime) && ghostTime > 0
  const creatorChallenge = state.currentTrack?.creatorChallenge
  const openRoute = state.currentTrack?.routeKind === 'point-to-point'
  const raceMode = resolvedRaceMode(state.preferences.raceMode, openRoute, ghostAvailable)
  const modes = openRoute
    ? [['normal', 'Race AI'], ['time-trial', 'Time Trial'], ['ghost', 'Ghost Race'],
      ...(BOOST_PRACTICE_AVAILABLE ? [['boost-practice', 'Boost Practice']] as const : [])] as const
    : [['normal', 'Normal Race'], ['ghost', 'Ghost Race'],
      ...(BOOST_PRACTICE_AVAILABLE ? [['boost-practice', 'Boost Practice']] as const : [])] as const
  const available = modes.filter(([id]) => id !== 'ghost' || ghostAvailable || creatorChallenge)
  const index = available.findIndex(([id]) => id === raceMode)
  const next = available.length > 1 ? available[(index + 1) % available.length] : undefined
  nextMode = next ? () => actions.preferences({ ...read().preferences, raceMode: next[0],
    ...(next[0] === 'ghost' && creatorChallenge && !openRoute ? { raceLaps: creatorChallenge.laps } : {}) }) : undefined
  modeButton.dataset.raceMode = raceMode
  modeButton.dataset.availableModes = available.map(([id]) => id).join(' ')
  paintCycle(modeButton, modes.find(([id]) => id === raceMode)?.[1] ?? 'Normal Race', 'Race mode', next?.[1])
  description.textContent = describeRaceMode({ raceMode, creatorChallenge, ghost, ghostAvailable, ghostTime, openRoute })
    return { ghost, creatorChallenge, openRoute, raceMode }
  }
  return { mode, updateMode }
}

function createSetupLaps(actions: Actions, read: () => AppSnapshot) {
  const lapSection = createUiSurface('section', 'setup-section', 'dense')
  lapSection.append(element('h3', 'setup-label', 'Laps'))
  const stepLaps = (direction: -1 | 1) => {
    const state = read()
    const laps = state.preferences.raceLaps ?? 2
    const next = stepRaceLaps(laps, direction)
    if (next !== laps) actions.preferences({ ...state.preferences, raceLaps: next })
  }
  const decrement = button('−', 'laps-decrease', () => stepLaps(-1), 'setup-choice setup-lap-step')
  decrement.setAttribute('aria-label', 'Fewer laps')
  const increment = button('+', 'laps-increase', () => stepLaps(1), 'setup-choice setup-lap-step')
  increment.setAttribute('aria-label', 'More laps')
  const lapValue = element('output', 'setup-lap-value')
  lapValue.setAttribute('aria-live', 'polite')
  const stepper = element('div', 'setup-lap-stepper')
  stepper.append(decrement, lapValue, increment)
  const lapHint = element('p', 'modal-subtitle setup-lap-hint')
  lapHint.id = 'lap-ghost-availability'
  lapValue.setAttribute('aria-describedby', lapHint.id)
  lapSection.append(stepper, lapHint)
  function updateLaps(state: AppSnapshot, { ghost, creatorChallenge, openRoute }: RaceModeState, availableSetups?: readonly GhostSetup[]) {
  const laps = state.preferences.raceLaps ?? 2
  const savedSetups = availableSetups ?? (creatorChallenge
    ? [{ car: creatorChallenge.car, laps: creatorChallenge.laps }]
    : ghost.kind === 'exact' ? [{ car: state.preferences.car, laps: openRoute ? 1 : laps }]
      : ghost.kind === 'different-setup' ? [ghost.setup] : [])
  const lapLabel = (count: number) => count === 1 ? '1 lap' : `${count} laps`
  lapValue.dataset.raceLaps = String(laps)
  lapValue.textContent = String(laps)
  lapValue.setAttribute('aria-label', lapLabel(laps))
  decrement.disabled = laps <= 1
  increment.disabled = laps >= MAX_RACE_LAPS
  lapValue.removeAttribute('aria-description')
  lapValue.removeAttribute('title')
  const ghostLaps = RACE_LAP_COUNTS.filter(count => creatorChallenge?.laps === count ||
    savedSetups.some(setup => setup.car === state.preferences.car && setup.laps === count))
  if (ghostLaps.includes(laps)) appendGhostIndicator(lapValue, creatorChallenge ? 'Creator ghost available' : 'Saved ghost available for this car')
  lapHint.textContent = ghostLaps.length ? `Ghost available: ${ghostLaps.map(lapLabel).join(', ')}` : ''
  lapHint.hidden = ghostLaps.length === 0

    return savedSetups
  }
  return { lapSection, updateLaps }
}

function populateSoloPreparation(frame: SetupFrame, state: AppSnapshot, actions: Actions, { mode, lapSection, lightingSection, selectCar, flyover }: {
  mode: HTMLElement; lapSection: HTMLElement; lightingSection: HTMLElement
  selectCar: (car: AppSnapshot['preferences']['car']) => void
  flyover: HTMLElement | undefined
}): void {
  const settings = createUiSurface('div', 'setup-settings-group')
  settings.setAttribute('role', 'group')
  settings.setAttribute('aria-label', 'Race configuration')
  settings.append(...(state.currentTrack?.routeKind === 'point-to-point' ? [] : [lapSection]), mode)

  populateRacePreparation(frame.body, {
    car: state.preferences.car, selectCar, preview: flyover, metadata: '', vintage: state.quests?.vintageSkin === 'equipped',
    paints: Object.fromEntries(CAR_IDS.map(car => [car, getCarPaint(state.quests?.ledger.paintGarage, car).equipped])),
    sections: [settings, lightingSection],
  })
  const raceContext = frame.body.querySelector<HTMLElement>('.race-preparation-meta')
  const previewPanel = frame.body.querySelector('.race-flyover-panel')
  if (raceContext) {
    raceContext.classList.add('setup-race-context')
    if (previewPanel) frame.body.insertBefore(raceContext, previewPanel)
  }
  addGarageShortcut(frame.body, actions.garage)
}

function createRankedEntry(frame: SetupFrame, actions: Actions, read: () => AppSnapshot, start: HTMLButtonElement) {
  const rankedEntry = createUiSurface('section', 'setup-section')
  const rankedHint = element('p', 'modal-subtitle')
  rankedHint.setAttribute('role', 'status')
  const rankedStart = button('Ranked time trial', 'setup-start-ranked', () => {
    const state = read()
    if (state.rankedSetupAvailable && state.rankedRun?.kind !== 'issuing') actions.startRanked?.()
  }, 'tf-menu-action')
  rankedEntry.append(element('h3', 'setup-label', 'Global competition'), rankedHint, rankedStart)
  rankedEntry.hidden = true
  function syncRankedEntry(): void {
    const state = read()
    const available = Boolean(state.rankedSetupAvailable && actions.startRanked)
    const issuing = state.rankedRun?.kind === 'issuing'
    rankedEntry.hidden = !available
    if (available && !rankedEntry.parentElement) frame.body.append(rankedEntry)
    if (!available) rankedEntry.remove()
    rankedStart.disabled = !available || issuing
    start.disabled = available && issuing
    rankedHint.textContent = issuing ? 'Requesting a ranked session…'
      : state.rankedRun?.kind === 'failed' ? state.rankedRun.message
      : 'One lap · Stock car · Normal. Other race settings do not apply.'
  }
  return syncRankedEntry
}

function createSetupFeatureLab(frame: SetupFrame, actions: Actions, read: () => AppSnapshot) {
  let lab: HTMLElement | undefined
  const canPreview = () => read().featureLab === true && Boolean(actions.previewSkin) && !read().cup
  function syncFeatureLab(): void {
    if (!canPreview()) {
      lab?.remove()
      lab = undefined
      return
    }
    if (lab) return
    const panel = createUiSurface('section', 'setup-section')
    panel.append(element('h3', 'setup-label', 'Admin Feature Lab'), element('p', 'modal-subtitle', 'Unranked preview · no rewards or records saved.'))
    for (const skin of featureLabCatalog().skins) {
      panel.append(button(`Test ${skin.label}`, `setup-lab-${skin.id}`, () => {
        if (lab === panel && canPreview()) actions.previewSkin?.(skin.id)
      }, 'tf-menu-action'))
    }
    lab = panel
    frame.body.append(panel)
  }

  return syncFeatureLab
}

function updateSetupPreview(frame: SetupFrame, state: AppSnapshot, { lightingToggle, weatherToggle }: ReturnType<typeof createSetupLighting>, openRoute: boolean, preview?: HTMLElement): void {
  const lighting = state.raceLighting ?? state.currentTrack?.lighting ?? 'day'
  updateLightingToggle(lightingToggle, lighting)
  if (weatherToggle) updateWeatherToggle(weatherToggle, state.raceWeather ?? DEFAULT_WEATHER)
  const meta = frame.body.querySelector<HTMLElement>('.race-preparation-meta')
  if (meta) {
    const routeLabel = openRoute ? 'Point-to-point · Single run' : 'Circuit'
    const difficulty = DIFFICULTY_SPECS[state.preferences.difficulty].name
    meta.replaceChildren(
      element('span', 'setup-context-route', routeLabel),
      element('span', 'setup-context-difficulty', `Difficulty · ${difficulty}`),
    )
    meta.setAttribute('aria-label', `${routeLabel}. Difficulty: ${difficulty}`)
  }
  const previousPreview = frame.body.querySelector('.race-flyover-panel')
  if (preview && preview !== previousPreview) {
    if (previousPreview) previousPreview.replaceWith(preview)
    else frame.body.prepend(preview)
  } else if (!preview) previousPreview?.remove()

}

function createSetupMasteryUpdater(actions: Actions) {
  let previousMasteryKey: string | undefined
  function updateMastery(state: AppSnapshot, raceMode: RaceModeState['raceMode'], preview?: HTMLElement): void {
    if (!preview) return
    const mastery = trackMastery(state.career, state.currentTrack)
    const key = JSON.stringify([mastery, state.career?.readOnly, actions.masteryEligible, raceMode])
    if (previousMasteryKey === key && preview.querySelector('.map-mastery')) return
    previousMasteryKey = key
    preview.querySelector('.map-mastery')?.remove()
    if (!mastery) return
    if (actions.masteryEligible === false || raceMode === 'boost-practice') {
      const note = element('p', 'map-mastery mastery-next-goal', actions.masteryEligible === false
        ? 'Course too short for Career mastery' : 'Practice does not earn mastery')
      preview.prepend(note)
      return
    }
    preview.prepend(createMapMastery(mastery, state.career?.readOnly ?? true))
  }
  return updateMastery
}

function createSetupCarPickerUpdater(frame: SetupFrame, selectCar: (car: AppSnapshot['preferences']['car']) => void) {
  let previousPickerKey: string | undefined
  function updateCarPicker(state: AppSnapshot, savedSetups: readonly GhostSetup[]): void {
  const vintage = state.quests?.vintageSkin === 'equipped'
  const paints = Object.fromEntries(CAR_IDS.map(car => [car, getCarPaint(state.quests?.ledger.paintGarage, car).equipped]))
  const masteredCars = state.currentTrack ? state.career?.progress.mastery[courseIdentity(state.currentTrack)]?.winningCars : undefined
  const pickerKey = `${JSON.stringify(masteredCars ?? [])}:${state.preferences.car}:${vintage}:${JSON.stringify(savedSetups)}:${JSON.stringify(paints)}`
  if (pickerKey !== previousPickerKey) {
    previousPickerKey = pickerKey
    const picker = frame.body.querySelector('.race-preparation-picker')
    const fresh = createCarPicker(state.preferences.car, selectCar, { ghostSetups: savedSetups, vintage, paints, masteredCars })
    // Retain buttons, images and focus; update selection, replay badges and summary only.
    for (const choice of picker?.querySelectorAll<HTMLButtonElement>('.car-choice') ?? []) {
      const next = fresh.querySelector<HTMLButtonElement>(`[data-car="${choice.dataset.car}"]`)
      if (!next) continue
      const image = choice.querySelector<HTMLImageElement>('.car-silhouette')
      const nextImage = next.querySelector<HTMLImageElement>('.car-silhouette')
      if (image && nextImage && image.src !== nextImage.src) image.src = nextImage.src
      choice.classList.toggle('active', next.classList.contains('active'))
      choice.setAttribute('aria-pressed', next.getAttribute('aria-pressed') ?? 'false')
      syncCarIndicators(choice, next)
    }
    const summary = fresh.querySelector('.car-summary')
    if (summary) picker?.querySelector('.car-summary')?.replaceWith(summary)
  }
  }
  return updateCarPicker
}

function updateSetupStartLabel(start: HTMLButtonElement, raceMode: RaceModeState['raceMode']): void {
  const startLabel = raceMode === 'boost-practice' ? 'Start Boost Practice'
    : raceMode === 'ghost' ? 'Start Ghost Race' : raceMode === 'time-trial' ? 'Start Time Trial' : 'Start Race'
  if (start.textContent !== startLabel) {
    // Keep the mounted optical and touch layers.
    const label = [...start.childNodes].find(node => node.nodeType === Node.TEXT_NODE)
    if (label) label.textContent = startLabel
  }
}
