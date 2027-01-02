import { cupDraftRecovery, type RecoveredCupDraft } from './cupDraftRecovery'
import { adminDialogs, reviewButton } from './adminDialog'
import { adminField } from './adminComponents'
import { lineExport } from '@/application/calibration/cupOptimizationClient'
import type { CupLineWitness } from '@/application/calibration/mixedLineSearch'
import { racerIdentity, racerVersion } from './contentStudio/racerIdentity'
import { populateRacerChoices } from './contentStudio/racerChoices'
import { createBundledRacerPreview, createRacerEditorPreview, loadRacerPortrait } from './contentStudio/racerEditorArtwork'
import { avatarAsset, cardAsset, decodeRacerRef, racerRef, type RacerRecord, type RacerRef } from '@/domain/contentStudio/racers'
import { resolveRacerScene } from '@/domain/contentStudio/cardScenes'
import { applyCupScene } from '@/ui/components/cardScene'
import type { RacerClient } from './contentStudio/racerClient'
import { confirmStatus } from './adminFeedback'
import { decodeMixedCupCalibration, isScoredCup, validCupCalibration, cupTargets, cupTarget, type CupRoundTarget, type MixedCupCalibration } from '@/domain/race/mixedCup'
import { createCupCalibration } from './cupMixedCalibration'
import { lineMetric } from './cupLineInsights'
import { validCupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { decodeCupRoundSettings, type CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { WEATHER_DEFINITIONS } from '@/domain/race/weather'
import { createCupRoundEditor } from './cupRoundEditor'
import { createCupEventIdSuffix, cupEventId } from './cupEventId'
import { createStudioNavigation } from './studioNavigation'
import { createCupLineStudio, frozenExports } from './cupLineStudio'
import { createDriftCupStudio } from './driftCupStudio'
import { createCupWizard } from './cupWizard'
import { publicationPreview } from './cupPublicationPreview'
import { createCupVerificationRecovery } from './operations/cupVerificationRecovery'
import { createCupCalendarPanel } from './cupCalendarPanel'
import type { CupArtworkClient } from './cupLegendaryArtwork'
import { createDraftSchedule } from './cupDraftSchedule'
import { draftArtwork } from './cupArtwork'
import { CAR_IDS, isCarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork } from '@/presentation/racerArtwork'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import { createCupSkinChoices, cupRankSelect, cupSkinOptions, type CupSkinChoices } from './contentStudio/cupSkinChoices'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import './cupDraft.css'

type CupClient = Pick<RacerClient, 'listRacers' | 'readAsset'> & Partial<Pick<RacerClient, 'listAssets' | 'readRacer'>>
type Request = (body?: Record<string, unknown>) => Promise<unknown>

function cupArtworkClient(client?: CupClient): CupArtworkClient | undefined {
  if (!client?.listAssets || !client.readRacer) return undefined
  const { listAssets, listRacers, readAsset, readRacer } = client
  return { listAssets, listRacers, readAsset, readRacer }
}
interface Summary {
  id: string
  definition: { title: string; date: string; id: string; car: string; scoring?: string; calibration?: MixedCupCalibration; roundSettings?: readonly CupRoundSettings[]; racerReward?: RacerRef; extraReward?: { skinId: string; topRank: number } }
  tracks: { name: string; revision: string }[]
}
const LEGACY_ROUNDS = 3
function validSummaryDefinition(value: Summary['definition'] | undefined): value is Summary['definition'] {
  return !!value && typeof value.title === 'string' && typeof value.date === 'string' &&
    typeof value.id === 'string' && typeof value.car === 'string'
}

function validSummaryTracks(tracks: Summary['tracks'] | undefined, definition: Summary['definition']): tracks is Summary['tracks'] {
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > MAX_CUP_ROUNDS ||
      tracks.some(track => typeof track?.name !== 'string' || typeof track?.revision !== 'string')) return false
  const { scoring, calibration, roundSettings } = definition
  if (isScoredCup(scoring)) return validCupCalibration(scoring, calibration, decodeCupRoundSettings(roundSettings, tracks.length))
  if (calibration !== undefined) return false
  return roundSettings === undefined ? tracks.length === LEGACY_ROUNDS : !!decodeCupRoundSettings(roundSettings, tracks.length)
}

export function decodeCupSummary(value: unknown): Summary {
  if (!value || typeof value !== 'object') throw new Error('Invalid draft response.')
  const row = value as Partial<Summary>
  if (typeof row.id !== 'string' || !/^[a-f0-9]{64}$/.test(row.id) || !validSummaryDefinition(row.definition) ||
      !validSummaryTracks(row.tracks, row.definition)) throw new Error('Invalid draft response.')
  const racerReward = row.definition.racerReward === undefined ? undefined : decodeRacerRef(row.definition.racerReward ?? null)
  return { id: row.id, definition: { ...row.definition, ...(racerReward ? { racerReward } : {}) }, tracks: row.tracks }
}
function draftDetails(row: Summary, composer: ReturnType<typeof createCupDraftComposer>) {
  const detail = createUiSurface('section', 'admin-case admin-cup-draft', 'dense')
  const { skins, schedule } = composer
  detail.append(element('h3', '', row.definition.title),
    element('p', 'admin-cup-private-badge', 'PRIVATE DRAFT'),
    element('p', 'admin-muted', `${row.definition.car} · Cup ID date ${row.definition.date} UTC`),
    schedule.hint(row.definition.date),
    element('p', '', `${row.definition.racerReward ? `${row.definition.racerReward.label} racer cards` : 'Standard ranked racer cards · Top 3 Legendary'}${row.definition.extraReward ? ` · Top ${row.definition.extraReward.topRank}: ${skins.label(row.definition.extraReward.skinId)}` : ''}`))
  if (row.definition.racerReward) detail.append(element('p', 'admin-muted racer-id', racerIdentity(row.definition.racerReward)))
  const { calibration } = row.definition
  if (calibration) detail.append(element('p', 'admin-muted', 'Stock car · Each target earns 500 Cup points.'))
  const list = element('ol', 'admin-cup-track-order')
  row.tracks.forEach((track, index) => {
    const item = element('li')
    item.append(element('span', 'admin-muted', `ROUND ${index + 1}`), element('strong', '', track.name))
    const settings = row.definition.roundSettings?.[index]
    if (settings) item.append(element('small', 'admin-muted', `${settings.laps} ${settings.laps === 1 ? 'lap' : 'laps'} · ${settings.lighting} · ${WEATHER_DEFINITIONS[settings.weather].label}`))
    const target = cupTarget(calibration, index)
    if (target) {
      const label = target.kind === 'race' ? 'Race' : `Drift · ${target.driftSeconds}s limit`
      item.append(element('small', '', `${label} · Target ${targetMetric(target)}`))
    }
    list.append(item)
  })
  detail.append(list, element('p', 'admin-muted', `Revision ${row.id.slice(0, 12)}`))
  return detail
}
interface CupDraftState {
  busy: boolean
  prepared: { row: Summary; draft: Record<string, unknown>; witnesses: readonly CupLineWitness[] } | undefined
}

type CupDraftContext = {
  state: CupDraftState
  request: Request
  current: () => boolean
  status: HTMLElement
  review: HTMLElement
  composer: ReturnType<typeof createCupDraftComposer>
  run: (work: () => Promise<void>) => Promise<void>
  load: () => Promise<void>
  showCreate: () => void
  startLines: (row: Summary, witnesses?: readonly CupLineWitness[]) => void
  closeLines: (id: string) => void
  published: (id: string) => void
  refreshCalendar: () => Promise<void> | undefined
  recoveryRequest: Request | undefined
}

export function createCupDraftPanel(request: Request, current: () => boolean, calendarRequest?: () => Promise<unknown>, advanceRequest?: Request, options: { recoveryRequest?: Request; racerClient?: CupClient; sessionCurrent?: () => boolean } = {}) {
  const { recoveryRequest, racerClient } = options
  const panel = element('div', 'admin-list admin-cup-studio')
  const status = statusText('admin-status')
  status.setAttribute('aria-label', 'Cup Studio status')
  const review = element('div', 'admin-cup-review')
  const history = element('div', 'admin-list')
  const state: CupDraftState = { busy: false, prepared: undefined }
  const composer = createCupDraftComposer(state, status, review, {
    validate: () => validateCupDraft(context), save: () => saveCupDraft(context),
  }, { request, current, schedule: createDraftSchedule(panel), ...(racerClient ? { racerClient } : {}) })
  const { form, title, car, date, lineup, resetReview, wizard, skins } = composer
  const historySection = createUiSurface('section', 'admin-cup-section', 'dense')
  const lines = createCupLineStudio({ request, current: options.sessionCurrent ?? current, download, publish: body => applyCupPublication(context, body),
    improve: (id, targets) => { void improveDraft(context, id, targets) } })
  historySection.append(lines.root, element('h2', '', 'Draft schedule'), history)
  const calendar = calendarRequest ? createCupCalendarPanel(calendarRequest, current, value => {
    if (state.busy || !current()) return
    if (lineup.hasFrozen()) lineup.reset()
    date.value = value
    date.dispatchEvent(new Event('input'))
    composer.identity.reset()
    resetReview()
    composer.recovery.save()
    navigation.show(0)
    wizard.show(0, false)
    navigation.element.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
    form.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, body => applyCupPublication(context, body), { skins, onCalendar: composer.schedule.sync, preview: request,
    artworkClient: cupArtworkClient(racerClient), ...(advanceRequest ? { advance: advanceRequest } : {}), ...(racerClient ? { racerClient } : {}) }) : undefined
  const create = element('div', 'admin-cup-view')
  create.append(composer.recovery.notice, draftArtwork(title, car), form)
  const drift = element('div', 'admin-cup-view')
  const views = [create, ...(calendar ? [calendar.element] : []), historySection, drift]
  const labels = ['Create Cup', ...(calendar ? ['Schedule'] : []), 'Saved drafts', 'Drift Studio']
  const navigation = createStudioNavigation(views, labels, calendar ? 1 : 0, 'cup', index => {
    if (views[index] === drift && !drift.firstChild) drift.append(createDriftCupStudio(current, download))
  })
  panel.append(navigation.element, skins.status, ...views, status)
  function setBusy(value: boolean): void {
    state.busy = value
    setCupDraftBusy(composer, history, value)
  }
  async function run(work: () => Promise<void>): Promise<void> {
    if (state.busy || !current()) return
    setBusy(true)
    try { await work() }
    catch (error) { if (current()) status.textContent = error instanceof Error ? error.message : 'Draft operation failed.' }
    finally { setBusy(false) }
  }
  async function load(): Promise<void> {
    const result = await request() as { items?: unknown }
    if (!current()) return
    if (!Array.isArray(result.items)) throw new Error('Invalid draft list.')
    const items = result.items.map(decodeCupSummary)
    items.sort((a, b) => a.definition.date.localeCompare(b.definition.date) || a.definition.title.localeCompare(b.definition.title))
    history.replaceChildren(...items.map(row => showCupDraft(context, row)))
    if (!items.length) history.append(element('p', 'admin-empty', 'No saved drafts.'))
  }
  const context: CupDraftContext = { state, request, current, status, review, composer, run, load,
    startLines: (row, witnesses) => { showView('drafts'); lines.start(row, witnesses) }, closeLines: lines.close, published: lines.published,
    showCreate: () => navigation.show(0), refreshCalendar: () => calendar?.refresh(), recoveryRequest }
  function showView(view: 'schedule' | 'create' | 'drafts') {
    navigation.show(view === 'create' ? 0 : view === 'drafts' ? views.indexOf(historySection) : calendar ? 1 : 0)
  }
  return { element: panel, dispose() { composer.recovery.dispose(); composer.calibrator.dispose(); lines.dispose() }, showView, revealWeek: (week: number) => calendar?.revealWeek(week),
    refresh: async () => {
      await skins.refresh()
      if (!current()) return
      composer.updateSkins()
      await Promise.all([run(load), calendar?.refresh(), composer.loadRacers()])
    } }
}

function createCupDraftFields() {
  const form = createUiSurface('section', 'admin-case admin-cup-composer', 'dense')
  const title = element('input', 'admin-announcement-input')
  title.maxLength = 80
  const eventId = element('input', 'admin-announcement-input')
  eventId.maxLength = 64
  eventId.readOnly = true
  eventId.placeholder = 'Generated from the Cup title'
  const date = element('input', 'admin-announcement-input')
  date.type = 'date'
  const car = element('select', 'admin-announcement-input')
  car.append(...CAR_IDS.map(id => new Option(CAR_SPECS[id].name, id)))
  const skin = element('select', 'admin-announcement-input')
  skin.setAttribute('aria-label', 'Optional extra vehicle skin')
  const rank = cupRankSelect()
  return { form, title, eventId, date, car, skin, rank }
}

function createCupDraftRewards(fields: ReturnType<typeof createCupDraftFields>, skins: CupSkinChoices) {
  const { car, skin, rank } = fields
  const includedRewards = element('p', 'admin-muted')
  const legendaryPreview = element('img', 'admin-cup-legendary-preview')
  legendaryPreview.loading = 'lazy'
  const extraRewardHelp = element('p', 'admin-muted')
  function updateSkins() {
    const previous = skin.value
    const available = skins.forCar(car.value)
    skin.replaceChildren(...cupSkinOptions(available))
    if (previous) {
      if (available.some(item => item.id === previous)) skin.value = previous
      if (!skin.value) skin.dispatchEvent(new Event('change'))
    }
    skin.disabled = available.length === 0
    rank.disabled = !skin.value
    const name = car.options[car.selectedIndex]?.textContent ?? car.value
    includedRewards.textContent = 'Included: ' + name + ' racer cards · Top ' + RACER_CARD_FEATURES.Legendary.definition.maxRank +
      ' Legendary cards · equip the same alternate-pose racer as your avatar.'
    if (isCarId(car.value)) {
      legendaryPreview.src = racerArtwork(car.value, 'Legendary')
      legendaryPreview.alt = `${name} Legendary racer reward`
    }
    extraRewardHelp.textContent = available.length ? 'Optional body skin from the registered vehicle catalog. Published skins show their revision.' :
      'No additional vehicle-body skins registered for this car. Legendary racer rewards are already included.'
  }
  return { includedRewards, legendaryPreview, extraRewardHelp, updateSkins }
}

function createCommonCupRacerCard(asset: NonNullable<ReturnType<typeof cardAsset>>, record: Awaited<ReturnType<RacerClient['readAsset']>> | undefined): HTMLElement {
  if (record && (record.content.kind !== 'racer-card' || record.content.artwork.type !== 'upload')) throw new Error('Published Common card artwork unavailable.')
  const card = 'car' in asset ? createBundledRacerPreview(asset, 'Common') : record ? createRacerEditorPreview(record, 'Common') : undefined
  if (!card) throw new Error('Common card artwork unavailable.')
  return card
}

function createRacerSelection(racerClient: Pick<RacerClient, 'listRacers' | 'readAsset'> | undefined, includedRewards: HTMLElement, legendaryPreview: HTMLImageElement, resetReview: () => void) {
  const racer = element('select', 'admin-announcement-input')
  racer.setAttribute('aria-label', 'Racer reward')
  populateRacerChoices(racer, [])
  const racerStatus = element('p', 'admin-muted')
  racerStatus.classList.add('admin-cup-racer-status')
  const racerPreview = createUiSurface('div', 'admin-cup-racer-preview', 'dense')
  racerPreview.hidden = true
  let racers: readonly RacerRecord[] = []
  let previewGeneration = 0
  async function updateRacerPreview() {
    const token = ++previewGeneration
    racerPreview.hidden = true
    const selected = selectedRacer()
    includedRewards.hidden = legendaryPreview.hidden = Boolean(selected)
    if (!selected || !racerClient) { racerStatus.textContent = ''; return }
    const asset = cardAsset(selected.definition, 'Common')
    if (!asset) { racerStatus.textContent = 'Common card unavailable.'; return }
    racerStatus.textContent = 'Loading Common card…'
    try {
      const [record, portrait] = await Promise.all(['id' in asset ? racerClient.readAsset(asset) : undefined, loadRacerPortrait(racerClient, avatarAsset(selected.definition, 'Common'))])
      if (token !== previewGeneration) return
      const card = createCommonCupRacerCard(asset, record)
      applyCupScene(card, resolveRacerScene(selected.definition.scenes, 'Common'))
      const art = card.querySelector('img')
      if (art) art.alt = `${selected.definition.label} Common racer card`
      const identity = element('div')
      const avatar = element('img')
      avatar.src = portrait
      avatar.alt = `${selected.definition.label} avatar`
      identity.append(avatar, element('strong', '', selected.definition.label), element('small', 'racer-id', racerVersion(selected)), element('small', '', 'Card + avatar'), element('small', 'admin-muted', 'Top 3 earn Legendary'))
      racerPreview.replaceChildren(card, identity)
      racerPreview.hidden = false
      racerStatus.textContent = ''
    } catch (error) { if (token === previewGeneration) racerStatus.textContent = error instanceof Error ? error.message : 'Could not load racer card.' }
  }
  async function loadRacers() {
    if (!racerClient) return
    try {
      const items = await racerClient.listRacers()
      const selected = racer.value
      racers = populateRacerChoices(racer, items)
      racer.value = selected
      if (selected && racer.value !== selected) { racer.value = ''; resetReview(); racerStatus.textContent = 'Previously selected racer is no longer available.' }
      else await updateRacerPreview()
    } catch (error) { racerStatus.textContent = error instanceof Error ? error.message : 'Could not load racers.' }
  }
  function selectedRacer() { return racers.find(item => `${item.definition.id}:${item.revision}` === racer.value) }
  racer.addEventListener('change', () => { void updateRacerPreview() })
  return { racer, racerStatus, racerPreview, loadRacers, selectedRacer }
}

function createDraftIdentity(fields: ReturnType<typeof createCupDraftFields>, edited: () => void) {
  const { title, date, eventId } = fields
  let suffix = createCupEventIdSuffix()
  let base: string | null = null
  function sync() {
    if (!base) eventId.value = cupEventId(title.value, date.value ? `${date.value}-${suffix}` : suffix)
  }
  title.addEventListener('input', () => { sync(); edited() })
  date.addEventListener('change', () => { sync(); edited() })
  return {
    copy: () => ({ title: title.value, date: date.value, eventId: eventId.value, suffix, base }),
    reuse(id: string, event: string) { base = id; eventId.value = event },
    reset() { base = null; suffix = createCupEventIdSuffix(); sync() },
    restore(copy: RecoveredCupDraft) {
      base = copy.base
      suffix = copy.suffix
      title.value = copy.title
      date.value = copy.date
      eventId.value = copy.eventId
    },
  }
}

interface RecoverableCupComposer {
  fields: ReturnType<typeof createCupDraftFields>
  identity: ReturnType<typeof createDraftIdentity>
  lineup: ReturnType<typeof createCupRoundEditor>
  racer: HTMLSelectElement
  skins: CupSkinChoices
}

function createComposerRecovery(composer: RecoverableCupComposer, request: Request, current: () => boolean, status: HTMLElement) {
  const { fields: { title, date, car, skin, rank }, identity, lineup, racer } = composer
  let restoring = false
  const recovery = cupDraftRecovery({ current, failure: message => { status.textContent = message },
    snapshot: async () => {
      const selected = car.value
      if (!isCarId(selected)) return
      const fields = { ...identity.copy(), car: selected, skin: skin.value, rank: Number(rank.value), racer: racer.value }
      return { ...fields, rounds: await lineup.snapshot() }
    },
    restore: async (copy, active) => {
      if (copy.base && !await currentCupDraftBase(request, copy.base)) return false
      if (!active() || !currentRewardSelection(composer, copy)) return false
      restoring = true
      try {
        identity.restore(copy)
        car.value = copy.car
        car.dispatchEvent(new Event('change'))
        skin.value = copy.skin
        rank.value = String(copy.rank)
        racer.value = copy.racer
        lineup.restoreCopy(copy.rounds)
        title.dispatchEvent(new Event('input'))
        date.dispatchEvent(new Event('input'))
        skin.dispatchEvent(new Event('change'))
        racer.dispatchEvent(new Event('change'))
        title.focus({ preventScroll: true })
      } finally { restoring = false }
      return true
    },
  })
  return { ...recovery, save() { if (!restoring) recovery.save() } }
}

function currentRewardSelection({ racer, skins }: RecoverableCupComposer, copy: RecoveredCupDraft) {
  return (!copy.racer || Array.from(racer.options).some(item => item.value === copy.racer)) &&
    (!copy.skin || skins.forCar(copy.car).some(item => item.id === copy.skin))
}

async function currentCupDraftBase(request: Request, id: string) {
  try { return decodeCupSummary(await request({ action: 'open', id })).id === id }
  catch { return false }
}

function createCupDraftComposer(state: CupDraftState, status: HTMLElement, review: HTMLElement, actions: { validate: () => Promise<void>; save: () => Promise<void> }, dependencies: { request: Request; current: () => boolean; racerClient?: CupClient; schedule: ReturnType<typeof createDraftSchedule> }) {
  const { request, racerClient, schedule } = dependencies
  const fields = createCupDraftFields()
  const { form, title, eventId, date, car, skin, rank } = fields
  const skins = createCupSkinChoices(racerClient)
  const { includedRewards, legendaryPreview, extraRewardHelp, updateSkins } = createCupDraftRewards(fields, skins)
  function resetReview() {
    if (state.prepared) status.textContent = ''
    state.prepared = undefined
    review.replaceChildren()
    save.hidden = true
  }
  const { racer, racerStatus, racerPreview, loadRacers, selectedRacer } = createRacerSelection(racerClient, includedRewards, legendaryPreview, resetReview)
  const controls = [title, eventId, date, car, skin, rank, racer]
  const preview = button('Validate and review', 'admin-cup-preview', () => { void actions.validate() }, 'tf-menu-action')
  const save = button('Confirm & save private draft', 'admin-cup-save', () => { void actions.save() }, 'tf-menu-action tf-menu-action--primary')
  save.hidden = true
  function edited() {
    resetReview()
    if (!state.busy) recovery.save()
  }
  const identity = createDraftIdentity(fields, edited)
  car.addEventListener('change', updateSkins)
  skin.addEventListener('change', () => { rank.disabled = !skin.value })
  for (const control of [car, skin, rank, racer]) control.addEventListener('change', edited)
  updateSkins()
  const lineup = createCupRoundEditor(edited, request)
  const recovery = createComposerRecovery({ fields, identity, lineup, racer, skins }, request,
    () => dependencies.current() && !state.busy, status)
  const wizard = createCupWizard([
    { title: 'Define your Cup', description: 'Give the event an identity, schedule and featured vehicle.',
      content: [adminField('Cup title', title), adminField('Event ID (automatic)', eventId),
        adminField('Cup ID date (Monday UTC)', date), schedule.hint(date), adminField('Featured vehicle', car)],
      validate: () => !title.value.trim() || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(eventId.value) || !date.value
        ? 'Enter a Cup title, valid event ID and start date.' : undefined },
    { title: 'Build the lineup', description: 'Choose Race and Drift tracks in any order.',
      content: [lineup.root], validate: lineup.validate },
    { title: 'Choose rewards', description: 'Pick a racer to award their card and avatar together.',
      content: [adminField('Racer reward', racer), racerStatus, racerPreview, includedRewards, legendaryPreview, extraRewardHelp, adminField('Optional extra vehicle skin', skin), adminField('Extra skin placement', rank)] },
    { title: 'Review your Cup', description: 'Validate the exact lineup and save a private draft. Practice and publication remain separate.',
      content: [preview, review, save] },
  ])
  form.append(wizard.root)
  return { ...fields, calibrator: createCupCalibration(review), skins, schedule, updateSkins, controls, preview, save, resetReview, identity, recovery, lineup, wizard, racer, loadRacers, selectedRacer }
}

function setCupDraftBusy(composer: ReturnType<typeof createCupDraftComposer>, history: HTMLElement, value: boolean): void {
  const { controls, skin, rank, preview, save, lineup } = composer
  for (const control of controls) control.disabled = value
  skin.disabled = value || skin.options.length <= 1
  rank.disabled = value || !skin.value
  preview.disabled = save.disabled = value
  composer.wizard.setBusy(value)
  lineup.setBusy(value)
  for (const control of history.querySelectorAll('button')) control.disabled = value
}

function applyCupPublication(context: CupDraftContext, body: Record<string, unknown>): void {
  const { request, current, status, run, load, refreshCalendar } = context
  if (body.action === 'edit-racer-reward') { void editPublishedRacer(context, body); return }
  if (body.action === 'edit-podium-reward') { void editPublishedReward(context, body); return }
  if (body.action === 'rename-published') { void renamePublishedCup(context, body); return }
  if (body.action === 'replace-legendary-artwork') { void replaceLegendaryArtwork(context, body); return }
  void run(async () => {
    const result = await request(body)
    if (!current()) return
    if (!result || typeof result !== 'object' || !('revision' in result) ||
        typeof result.revision !== 'string' || !/^[a-f0-9]{64}$/.test(result.revision) ||
        !('week' in result) || typeof result.week !== 'number' ||
        (body.action === 'publish' && result.revision !== body.revision) ||
        ((body.action === 'cancel-scheduled' || body.action === 'initialize-automatic') && result.week !== body.week) ||
        (body.action === 'initialize-automatic' && result.revision !== body.confirmed))
      throw new Error('Publication response could not be verified. Refresh the calendar.')
    if (body.action === 'publish' && typeof body.id === 'string') context.published(body.id)
    confirmStatus(status, body.action === 'initialize-automatic' ? 'Next automatic Cup initialized.' :
      body.action === 'cancel-scheduled' ? 'Automatic rotation restored.' : 'Cup published.')
    await Promise.all([load(), refreshCalendar()])
  })
}

function confirmLegendaryArtwork(result: unknown, body: Record<string, unknown>): void {
  const message = 'Legendary artwork update could not be verified. Refresh the calendar.'
  if (!result || typeof result !== 'object' || !('revision' in result) || result.revision !== body.revision ||
      !('week' in result) || result.week !== body.week || !('racerReward' in result)) throw new Error(message)
  const expected = decodeRacerRef(body.expectedRacer)
  const actual = decodeRacerRef(result.racerReward)
  const identity = ({ id, label, avatar, avatarVariants }: RacerRef) => JSON.stringify({ id, label, avatar, avatarVariants })
  if (actual.revision === expected.revision || identity(actual) !== identity(expected)) throw new Error(message)
}

async function replaceLegendaryArtwork(context: CupDraftContext, body: Record<string, unknown>) {
  const { request, current, status, run, refreshCalendar } = context
  await run(async () => {
    try {
      const result = await request(body)
      if (!current()) return
      confirmLegendaryArtwork(result, body)
      confirmStatus(status, 'Legendary Cup art replaced.')
    } finally { if (current()) await refreshCalendar() }
  })
}

async function editPublishedRacer(context: CupDraftContext, body: Record<string, unknown>): Promise<void> {
  const { request, current, status, run, refreshCalendar } = context
  await run(async () => {
    try {
      const result = await request(body)
      if (!current()) return
      if (!result || typeof result !== 'object' || !('revision' in result) || result.revision !== body.revision ||
          !('week' in result) || result.week !== body.week || !('racerReward' in result) ||
          !sameRacerResponse(result.racerReward, body.racerReward)) throw new Error('Racer update could not be verified.')
      confirmStatus(status, body.racerReward === null ? 'Cup now uses the featured vehicle racer.' : 'Cup racer reward updated.')
    } finally { if (current()) await refreshCalendar() }
  })
}

function sameRacerResponse(actual: unknown, expected: unknown): boolean {
  if (actual === null || expected === null) return actual === expected
  try { return JSON.stringify(decodeRacerRef(actual)) === JSON.stringify(decodeRacerRef(expected)) }
  catch { return false }
}

function sameRewardResponse(actual: unknown, expected: unknown): boolean {
  if (actual === null || expected === null) return actual === expected
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object') return false
  return 'skinId' in actual && 'skinId' in expected && actual.skinId === expected.skinId &&
    'topRank' in actual && 'topRank' in expected && actual.topRank === expected.topRank
}

async function editPublishedReward(context: CupDraftContext, body: Record<string, unknown>): Promise<void> {
  const { request, current, status, run, refreshCalendar } = context
  await run(async () => {
    try {
      const result = await request(body)
      if (!current()) return
      if (!result || typeof result !== 'object' || !('revision' in result) || result.revision !== body.revision ||
          !('week' in result) || result.week !== body.week || !('reward' in result) ||
          !sameRewardResponse(result.reward, body.reward))
        throw new Error('Reward update could not be verified.')
      confirmStatus(status, 'Cup reward updated.')
    } finally { if (current()) await refreshCalendar() }
  })
}

async function renamePublishedCup(context: CupDraftContext, body: Record<string, unknown>): Promise<void> {
  const { request, current, status, run, refreshCalendar } = context
  await run(async () => {
    const result = await request(body)
    if (!current()) return
    if (!result || typeof result !== 'object' || !('revision' in result) || result.revision !== body.revision ||
        !('week' in result) || result.week !== body.week || !('title' in result) || result.title !== body.title)
      throw new Error('Title update could not be verified. Refresh the calendar.')
    confirmStatus(status, 'Cup title updated.')
    await refreshCalendar()
  })
}

function sameLineup(source: Summary, preview: Summary) {
  const fields = ({ id, date, title, scoring, roundSettings, racerReward, extraReward }: Summary['definition']) =>
    [id, date, title, scoring, roundSettings, racerReward, extraReward]
  return source.id !== preview.id && JSON.stringify(fields(source.definition)) === JSON.stringify(fields(preview.definition)) &&
    source.tracks.length === preview.tracks.length && source.tracks.every((track, i) => track.revision === preview.tracks[i]?.revision)
}

function strongerWitnesses(request: Request, original: Summary) {
  const { id } = original
  return Promise.all(original.tracks.map(async (_, round) => {
    const response = await request({ action: 'line-export', id, round })
    const tape = lineExport(response, id, round)
    if (!tape) throw new Error('Missing best line. Refresh this draft.')
    return tape
  }))
}

function targetMetric(target: CupRoundTarget) {
  return target.kind === 'race' ? lineMetric(target.raceMicros, false) : lineMetric(target.driftPoints, true)
}

function targetChanges(old: MixedCupCalibration, calibration: MixedCupCalibration) {
  const before = cupTargets(old)
  const after = cupTargets(calibration)
  if (before.length !== after.length) throw new Error('Round count changed.')
  return before.map((target, index) => {
    const next = after[index]
    if (!next || next.kind !== target.kind || (target.kind === 'drift' && next.kind === 'drift' && target.driftSeconds !== next.driftSeconds))
      throw new Error('Round rules changed.')
    return `${index + 1}. ${target.kind === 'race' ? 'Race' : 'Drift'}  ${targetMetric(target)} → ${targetMetric(next)}`
  }).join('\n')
}

async function improveDraft(context: CupDraftContext, sourceId: string, calibration: MixedCupCalibration) {
  const { state, request, current, run, load } = context
  if (state.busy || !current()) return
  await run(async () => {
    const source = await request({ action: 'open', id: sourceId })
    if (!current()) return
    const original = decodeCupSummary(source)
    const { id, definition } = original
    const old = definition.calibration
    if (id !== sourceId || !old)
      throw new Error('Refresh the draft to review its targets.')
    const { title, date, car, roundSettings, scoring, racerReward, extraReward } = definition
    const draft = { title, date, car, eventId: definition.id, tracks: frozenExports(source, original.tracks.length), roundSettings, scoring, racerReward, extraReward, calibration }
    const preview = decodeCupSummary(await request({ action: 'preview', draft }))
    if (!current()) return
    if (!sameCalibration(preview, calibration, car) || !sameLineup(original, preview))
      throw new Error('The Cup changed during review. Refresh the draft list.')
    const changes = targetChanges(old, calibration)
    if (!await adminDialogs.confirm(`Save a new private draft of ${title}?\n\n${changes}\n\nAll targets need fresh verification. The original Cup stays unchanged.`, 'Save private copy')) return
    const witnesses = await strongerWitnesses(request, original)
    if (!current()) return
    const copy = decodeCupSummary(await request({ action: 'save', draft, confirmed: preview.id, sourceId }))
    if (!current()) return
    if (copy.id !== preview.id) throw new Error('Saved draft revision changed. Refresh the draft list.')
    context.startLines(copy, witnesses)
    await load()
  })
}

function loadDraftRewards(composer: CupDraftContext['composer'], source: Summary) {
  const { skin, rank } = composer
  composer.racer.value = source.definition.racerReward ? `${source.definition.racerReward.id}:${source.definition.racerReward.revision}` : ''
  if (source.definition.racerReward && (!composer.selectedRacer() || composer.selectedRacer()?.revision !== source.definition.racerReward.revision))
    throw new Error('The draft racer revision is unavailable. Select another racer.')
  composer.racer.dispatchEvent(new Event('change'))
  const extra = source.definition.extraReward
  if (extra && ![...skin.options].some(item => item.value === extra.skinId)) throw new Error('The draft skin revision is unavailable. Refresh Cup Studio.')
  if (extra) {
    skin.value = extra.skinId
    rank.value = String(extra.topRank)
  }
}

async function reuseCupDraft(context: CupDraftContext, row: Summary): Promise<void> {
  const { request, current, status, run, composer } = context
  const { title, date, car, skin, rank, lineup, resetReview, form } = composer
  await run(async () => {
    const value = await request({ action: 'open', id: row.id })
    if (!current()) return
    const source = decodeCupSummary(value)
    if (source.id !== row.id || !isCarId(source.definition.car) || source.tracks.some((track, index) => track.revision !== row.tracks[index]?.revision))
      throw new Error('The source draft changed. Refresh the draft list.')
    lineup.loadFrozen(frozenExports(value, source.tracks.length), source.tracks.map(track => track.name), source.definition.roundSettings, source.definition.calibration)
    title.value = source.definition.title
    composer.identity.reuse(source.id, source.definition.id)
    date.value = source.definition.date
    date.dispatchEvent(new Event('input'))
    skin.value = ''
    rank.value = '1'
    car.value = source.definition.car
    car.dispatchEvent(new Event('change'))
    title.dispatchEvent(new Event('input'))
    loadDraftRewards(composer, source)
    resetReview()
    status.textContent = 'Review the lineup and race conditions before validating. Changed rules require new practice.'
    context.showCreate()
    form.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  })
  if (current()) { composer.wizard.show(0, false); car.focus() }
}

function sameCalibration(row: Summary, expected: MixedCupCalibration | undefined, car: string) {
  if (expected && row.definition.car !== car) return false
  return JSON.stringify(decodeMixedCupCalibration(row.definition.calibration)) === JSON.stringify(expected)
}

function reviewHint(row: Summary) {
  return row.definition.calibration ? 'Save to verify all targets on the server. Further optimization will leave these targets fixed.' :
    'Track readiness validated. Actual test races have not been completed. Save to start parallel line searches and server verification.'
}

async function validateCupDraft(context: CupDraftContext): Promise<void> {
  const { state, request, current, status, review, run, composer } = context
  const { title, eventId, date, car, skin, rank, lineup, save, resetReview } = composer
  resetReview()
  status.textContent = ''
  await run(async () => {
    const rounds = await composer.calibrator.prepare(car.value, await lineup.read())
    if (!current()) return
    const selectedRacer = composer.selectedRacer()
    const draft = { ...(selectedRacer ? { racerReward: racerRef(selectedRacer) } : {}), title: title.value, eventId: eventId.value, date: date.value, car: car.value, ...rounds,
      ...(skin.value ? { extraReward: { skinId: skin.value, topRank: Number(rank.value) } } : {}) }
    const row = decodeCupSummary(await request({ action: 'preview', draft }))
    if (!current()) return
    if (JSON.stringify(row.definition.racerReward ?? undefined) !== JSON.stringify(draft.racerReward)) throw new Error('The racer reward could not be verified.')
    if (!sameRewardResponse(row.definition.extraReward ?? null, draft.extraReward ?? null)) throw new Error('The vehicle reward could not be verified.')
    if (!sameCalibration(row, rounds.calibration, car.value))
      throw new Error('Calibration targets changed. Review the lineup again.')
    const { evidence, witnesses } = composer.calibrator.take()
    state.prepared = { row, draft, witnesses }
    review.replaceChildren(draftDetails(row, context.composer), element('p', 'admin-muted', reviewHint(row)))
    if (evidence) review.append(evidence)
    save.hidden = false
    status.textContent = 'Review the exact schedule, track order and rewards before saving.'
  })
}

async function saveCupDraft(context: CupDraftContext): Promise<void> {
  const { state, request, current, status, run, load, composer: { resetReview, recovery } } = context
  const next = state.prepared
  if (!next || state.busy || !current() || !await adminDialogs.confirm(`Save this private Cup draft: ${next.row.definition.title}? No player will see it.`, 'Save draft')) return
  await run(async () => {
    const saved = decodeCupSummary(await request({ action: 'save', draft: next.draft, confirmed: next.row.id }))
    if (saved.id !== next.row.id) throw new Error('Saved draft revision changed. Refresh the draft list.')
    if (!current()) return
    recovery.clear()
    resetReview()
    confirmStatus(status, 'Private draft saved.')
    context.startLines(saved, next.witnesses)
    await load()
  })
}

function download(content: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = element('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}


function draftRecovery(context: CupDraftContext, draftId: string, detail: HTMLElement, actions: HTMLElement): HTMLElement {
  const host = element('div')
  const request = context.recoveryRequest
  if (!request) return host
  const open = button('Recover certification', 'admin-cup-recover-certification', () => {
    if (!context.current() || context.state.busy) return
    host.replaceChildren(createCupVerificationRecovery(request, () => context.current() && detail.parentElement !== null, draftId))
  }, 'tf-menu-action')
  actions.append(open)
  return host
}

function draftMetadataEditor(context: CupDraftContext, row: Summary): HTMLElement {
  const details = element('details')
  const title = element('input', 'admin-announcement-input')
  title.value = row.definition.title
  title.maxLength = 80
  const date = element('input', 'admin-announcement-input')
  date.type = 'date'
  date.value = row.definition.date
  const save = reviewButton('Save metadata copy', 'admin-cup-save-metadata', async () => {
    const nextTitle = title.value.trim(), nextDate = date.value
    if (context.state.busy || !context.current() || !validCupDisplayTitle(nextTitle) || !nextDate) return
    if (!await adminDialogs.confirm('Save a private copy with this title and date? Valid certification evidence is retained.', 'Save copy')) return
    void context.run(async () => {
      const result = decodeCupSummary(await context.request({ action: 'edit-draft-metadata', id: row.id, confirmed: row.id,
        title: nextTitle, date: nextDate }))
      if (!context.current()) return
      if (result.definition.title !== nextTitle || result.definition.date !== nextDate)
        throw new Error('The metadata update could not be verified.')
      confirmStatus(context.status, 'Private draft copy saved. Check publication readiness for retained certificates.')
      await context.load()
    })
  }, 'tf-menu-action')
  details.append(element('summary', '', 'Edit title or date'), adminField('Cup title', title), adminField('Cup ID date (Monday UTC)', date), context.composer.schedule.hint(date),
    element('p', 'admin-muted', 'Keeps the original draft. Unchanged race rules can reuse valid certification. The live schedule is not changed.'), save)
  return details
}

function showCupDraft(context: CupDraftContext, row: Summary): HTMLElement {
  const { state, request, current, status, run, load } = context
  const detail = draftDetails(row, context.composer)
  detail.dataset.date = row.definition.date
  const readiness = element('p', 'admin-cup-readiness', `${row.tracks.length} frozen exports validated · certification: not checked`)
  const legacyPractice = element('p', 'admin-muted', 'Legacy practice: not checked (optional).')
  legacyPractice.hidden = !!row.definition.calibration
  detail.append(readiness, legacyPractice, element('p', 'admin-muted', row.definition.calibration ?
    'Verify all targets to unlock publication. You can publish while optimization continues.' : 'Verify and optimize reuses certified rounds. You can also drive any missing round in Championship → Cup testing. No track downloads or imports are needed.'))
  const actions = element('div', 'admin-actions')
  actions.append(button('Verify and optimize', 'admin-cup-verify-lines', () => {
    if (!state.busy && current()) context.startLines(row)
  }, 'tf-menu-action tf-menu-action--primary'))
  actions.append(button('Edit as new draft', 'admin-cup-reuse-draft', () => { void reuseCupDraft(context, row) }, 'tf-menu-action'))
  const exports = element('details')
  exports.append(element('summary', 'admin-muted', 'Optional individual track exports'))
  const exportActions = element('div', 'admin-actions')
  for (const [index, track] of row.tracks.entries()) {
    exportActions.append(button(`Download round ${index + 1}`, `admin-cup-download-${index}`, () => { void run(async () => {
      const value = await request({ action: 'open', id: row.id }) as { files?: unknown }
      if (!current()) return
      if (!Array.isArray(value.files) || typeof value.files[index] !== 'string') throw new Error('Missing frozen track export.')
      download(value.files[index], `round-${index + 1}-${track.revision.slice(0, 12)}.trackforge.json`)
    }) }, 'tf-menu-action'))
  }
  exports.append(exportActions)
  actions.append(reviewButton('Delete draft', 'admin-cup-delete', async () => {
    if (state.busy || !current() || !await adminDialogs.confirm(`Permanently delete private draft ${row.definition.title}?`, 'Delete draft')) return
    void run(async () => {
      await request({ action: 'delete', id: row.id, confirmed: row.id })
      context.closeLines(row.id)
      if (current()) { confirmStatus(status, 'Draft deleted.'); await load() }
    })
  }, 'tf-menu-action button-danger'))
  const preflight = element('div', 'admin-cup-review')
  actions.append(button('Check publication readiness', 'admin-cup-preflight', () => { void run(async () => {
    preflight.replaceChildren()
    const value = await request({ action: 'publication-preview', id: row.id })
    if (current()) {
      const result = publicationPreview(value, row.id, body => applyCupPublication(context, body), row.definition.racerReward ?? null)
      preflight.replaceChildren(result)
      readiness.textContent = `${row.tracks.length} frozen exports validated · certification: see preflight below`
    }
  }) }, 'tf-menu-action'))
  if (!row.definition.calibration) actions.append(button('Check legacy practice receipt', 'admin-cup-practice-receipt', () => { void run(async () => {
    const value = await request({ action: 'practice-receipt', id: row.id })
    if (!current()) return
    if (!value || typeof value !== 'object' || !('receipt' in value)) throw new Error('Invalid practice receipt response.')
    if (value.receipt === null) { legacyPractice.textContent = 'Legacy practice: not recorded (optional).'; return }
    if (typeof value.receipt !== 'object' || !('draftId' in value.receipt) || value.receipt.draftId !== row.id ||
        !('recordedAt' in value.receipt) || typeof value.receipt.recordedAt !== 'number' || !Number.isFinite(value.receipt.recordedAt))
      throw new Error('Invalid practice receipt response.')
    legacyPractice.textContent = `Legacy practice: recorded ${new Date(value.receipt.recordedAt).toLocaleString()} (not server-certified).`
  }) }, 'tf-menu-action'))
  const recovery = draftRecovery(context, row.id, detail, actions)
  detail.append(draftMetadataEditor(context, row), actions, recovery, preflight, exports)
  return detail
}
