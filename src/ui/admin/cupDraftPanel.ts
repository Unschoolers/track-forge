import { moveCupTrack } from '@/domain/race/cupLineup'
import { createCupWizard } from './cupWizard'
import { publicationPreview } from './cupPublicationPreview'
import { createCupCalendarPanel } from './cupCalendarPanel'
import { draftArtwork } from './cupArtwork'
import { CAR_IDS, isCarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork } from '@/presentation/racerArtwork'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { button, createUiSurface, element } from '@/ui/dom'
import './cupDraft.css'

type Request = (body?: Record<string, unknown>) => Promise<unknown>
interface Summary {
  id: string
  definition: { title: string; date: string; id: string; car: string; extraReward?: { skinId: string; topRank: number } }
  tracks: { name: string; revision: string }[]
}
export function decodeCupSummary(value: unknown): Summary {
  if (!value || typeof value !== 'object') throw new Error('Invalid draft response.')
  const row = value as Partial<Summary>
  if (typeof row.id !== 'string' || !/^[a-f0-9]{64}$/.test(row.id) || !row.definition ||
      typeof row.definition.title !== 'string' || typeof row.definition.date !== 'string' ||
      typeof row.definition.id !== 'string' || typeof row.definition.car !== 'string' ||
      !Array.isArray(row.tracks) || row.tracks.length !== 3 ||
      row.tracks.some(track => typeof track?.name !== 'string' || typeof track?.revision !== 'string')) throw new Error('Invalid draft response.')
  return { id: row.id, definition: row.definition, tracks: row.tracks }
}
function field(label: string, control: HTMLElement) {
  const wrapper = element('label', 'admin-announcement-field', label)
  wrapper.append(control)
  return wrapper
}
function option(label: string, value: string) {
  const node = element('option', '', label)
  node.value = value
  return node
}
function draftDetails(row: Summary) {
  const detail = createUiSurface('section', 'admin-case admin-cup-draft', 'dense')
  const date = new Date(`${row.definition.date}T00:00:00Z`)
  detail.append(element('h3', '', row.definition.title),
    element('p', 'admin-cup-private-badge', 'PRIVATE DRAFT'),
    element('p', 'admin-muted', `${row.definition.car} · ${row.definition.date} · 00:00 UTC`),
    element('p', '', `Local start: ${date.toLocaleString()}`),
    element('p', '', `Standard ranked racer cards · Top 3 Legendary${row.definition.extraReward ? ` · Top ${row.definition.extraReward.topRank}: ${row.definition.extraReward.skinId}` : ''}`))
  const list = element('ol', 'admin-cup-track-order')
  row.tracks.forEach((track, index) => {
    const item = element('li')
    item.append(element('span', 'admin-muted', `ROUND ${index + 1}`), element('strong', '', track.name))
    list.append(item)
  })
  detail.append(list, element('p', 'admin-muted', `Revision ${row.id.slice(0, 12)}`))
  return detail
}
interface CupDraftState {
  busy: boolean
  reusedTracks: readonly string[] | undefined
  prepared: { row: Summary; draft: Record<string, unknown> } | undefined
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
  refreshCalendar: () => Promise<void> | undefined
}

export function createCupDraftPanel(request: Request, current: () => boolean, calendarRequest?: () => Promise<unknown>, advanceRequest?: Request) {
  const panel = element('div', 'admin-list admin-cup-studio')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const review = element('div', 'admin-cup-review')
  const history = element('div', 'admin-list')
  const state: CupDraftState = { busy: false, reusedTracks: undefined, prepared: undefined }
  const composer = createCupDraftComposer(state, status, review, {
    validate: () => validateCupDraft(context), save: () => saveCupDraft(context),
  })
  const { form, title, car, date, clearReuse, resetReview, wizard } = composer
  const historySection = createUiSurface('section', 'admin-cup-section', 'dense')
  historySection.append(element('h2', '', 'Draft schedule'), history)
  const calendar = calendarRequest ? createCupCalendarPanel(calendarRequest, current, value => {
    if (state.busy || !current()) return
    if (state.reusedTracks) clearReuse.click()
    date.value = value
    resetReview()
    navigation.show(0)
    wizard.show(0, false)
    date.focus()
    form.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, body => applyCupPublication(context, body), advanceRequest) : undefined
  const create = element('div', 'admin-cup-view')
  create.append(draftArtwork(title, car), form)
  const views = [create, ...(calendar ? [calendar.element] : []), historySection]
  const labels = ['Create Cup', ...(calendar ? ['Schedule'] : []), 'Saved drafts']
  const navigation = createCupStudioNavigation(views, labels)
  panel.append(navigation.element, ...views, status)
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
  const context: CupDraftContext = { state, request, current, status, review, composer, run, load, showCreate: () => navigation.show(0), refreshCalendar: () => calendar?.refresh() }
  return { element: panel, refresh: async () => { await Promise.all([run(load), calendar?.refresh()]) } }
}

function createCupStudioNavigation(views: readonly HTMLElement[], labels: readonly string[]) {
  const nav = createUiSurface('div', 'admin-category admin-cup-navigation')
  nav.setAttribute('role', 'group')
  nav.setAttribute('aria-label', 'Cup Studio')
  const controls = labels.map((label, index) => button(label, `admin-cup-view-${index}`, () => show(index), 'tf-menu-action'))
  function show(index: number) {
    for (const [position, view] of views.entries()) view.hidden = index !== position
    for (const [position, control] of controls.entries()) control.setAttribute('aria-pressed', String(index === position))
  }
  nav.append(...controls)
  show(0)
  return { element: nav, show }
}

function createCupDraftFields() {
  const form = createUiSurface('section', 'admin-case admin-cup-composer', 'dense')
  const title = element('input', 'admin-announcement-input')
  title.maxLength = 80
  const eventId = element('input', 'admin-announcement-input')
  eventId.maxLength = 64
  const date = element('input', 'admin-announcement-input')
  date.type = 'date'
  const car = element('select', 'admin-announcement-input')
  car.append(...CAR_IDS.map(id => option(CAR_SPECS[id].name, id)))
  const skin = element('select', 'admin-announcement-input')
  const rank = element('select', 'admin-announcement-input')
  rank.append(...[1, 2, 3].map(value => option(`Top ${value}`, String(value))))
  const files = Array.from({ length: 3 }, () => {
    const input = element('input', 'admin-announcement-input')
    input.type = 'file'
    input.accept = '.json,.trackforge'
    return input
  })
  return { form, title, eventId, date, car, skin, rank, files }
}

function createCupDraftRewards(fields: ReturnType<typeof createCupDraftFields>) {
  const { car, skin, rank } = fields
  const includedRewards = element('p', 'admin-muted')
  const legendaryPreview = element('img', 'admin-cup-legendary-preview')
  legendaryPreview.loading = 'lazy'
  const extraRewardHelp = element('p', 'admin-muted')
  function updateSkins() {
    const available = Object.entries(VEHICLE_SKINS).filter(([, definition]) => definition.car === car.value)
    skin.replaceChildren(option('No extra vehicle skin', ''), ...available.map(([id, definition]) => option(definition.label, id)))
    skin.disabled = available.length === 0
    rank.disabled = !skin.value
    const name = car.options[car.selectedIndex]?.textContent ?? car.value
    includedRewards.textContent = 'Included: ' + name + ' racer cards · Top ' + RACER_CARD_FEATURES.Legendary.definition.maxRank +
      ' Legendary cards · equip the same alternate-pose racer as your avatar.'
    if (isCarId(car.value)) {
      legendaryPreview.src = racerArtwork(car.value, 'Legendary')
      legendaryPreview.alt = `${name} Legendary racer reward`
    }
    extraRewardHelp.textContent = available.length ? 'Optional body skin from the registered vehicle catalog.' :
      'No additional vehicle-body skins registered for this car. Legendary racer rewards are already included.'
  }
  return { includedRewards, legendaryPreview, extraRewardHelp, updateSkins }
}

function renderUploadOrder(root: HTMLElement, files: HTMLInputElement[], changed: () => void) {
  function move(index: number, direction: -1 | 1) {
    const ordered = moveCupTrack(files, index, direction)
    if (!ordered) return
    files.splice(0, files.length, ...ordered)
    changed()
    renderUploadOrder(root, files, changed)
  }
  root.replaceChildren(...files.map((file, index) => {
    const row = element('div', 'admin-cup-upload-row')
    const actions = element('div', 'admin-actions')
    const up = button('Move up', `admin-cup-round-up-${index}`, () => move(index, -1), 'tf-menu-action')
    const down = button('Move down', `admin-cup-round-down-${index}`, () => move(index, 1), 'tf-menu-action')
    up.disabled = index === 0
    down.disabled = index === files.length - 1
    up.dataset.boundary = String(up.disabled)
    down.dataset.boundary = String(down.disabled)
    actions.append(up, down)
    row.append(field(`Round ${index + 1} · Track Forge export`, file), actions)
    return row
  }))
}

function createCupDraftComposer(state: CupDraftState, status: HTMLElement, review: HTMLElement, actions: { validate: () => Promise<void>; save: () => Promise<void> }) {
  const fields = createCupDraftFields()
  const { form, title, eventId, date, car, skin, rank, files } = fields
  const reuseStatus = element('p', 'admin-muted')
  const { includedRewards, legendaryPreview, extraRewardHelp, updateSkins } = createCupDraftRewards(fields)
  function resetReview() {
    if (state.prepared) status.textContent = ''
    state.prepared = undefined
    review.replaceChildren()
    save.hidden = true
  }
  const controls = [title, eventId, date, car, skin, rank, ...files]
  const preview = button('Validate and review', 'admin-cup-preview', () => { void actions.validate() }, 'tf-menu-action')
  const save = button('Confirm & save private draft', 'admin-cup-save', () => { void actions.save() }, 'tf-menu-action tf-menu-action--primary')
  save.hidden = true
  for (const control of controls) control.addEventListener('change', resetReview)
  for (const control of [title, eventId]) control.addEventListener('input', resetReview)
  car.addEventListener('change', updateSkins)
  skin.addEventListener('change', () => { rank.disabled = !skin.value })
  updateSkins()
  const rounds = element('fieldset', 'admin-cup-rounds')
  rounds.append(element('legend', '', 'Race order'))
  const uploadFields = element('div', 'admin-cup-rounds')
  renderUploadOrder(uploadFields, files, resetReview)
  const clearReuse = button('Choose different tracks', 'admin-cup-clear-reused', () => {
    state.reusedTracks = undefined
    reuseStatus.textContent = ''
    uploadFields.hidden = false
    clearReuse.hidden = true
    resetReview()
  }, 'tf-menu-action')
  clearReuse.hidden = true
  rounds.append(reuseStatus, clearReuse, uploadFields)
  const wizard = createCupWizard([
    { title: 'Define your Cup', description: 'Give the event an identity, schedule and featured vehicle.',
      content: [field('Cup title', title), field('Unique event ID (lowercase, hyphens)', eventId),
        field('Start date (Monday UTC)', date), field('Featured vehicle', car)],
      validate: () => !title.value.trim() || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(eventId.value) || !date.value
        ? 'Enter a Cup title, valid event ID and start date.' : undefined },
    { title: 'Build the lineup', description: 'Choose the circuits in the order players will race them.',
      content: [rounds], validate: () => !state.reusedTracks && files.some(file => !file.files?.[0])
        ? 'Choose a track export for each round.' : undefined },
    { title: 'Choose rewards', description: 'Racer cards are included. Add an optional featured-car skin.',
      content: [includedRewards, legendaryPreview, extraRewardHelp, field('Optional extra vehicle skin', skin), field('Extra skin placement', rank)] },
    { title: 'Review your Cup', description: 'Validate the exact lineup and save a private draft. Practice and publication remain separate.',
      content: [preview, review, save] },
  ])
  form.append(wizard.root)
  return { ...fields, controls, preview, save, resetReview, reuseStatus, clearReuse, uploadFields, wizard }
}

function setCupDraftBusy(composer: ReturnType<typeof createCupDraftComposer>, history: HTMLElement, value: boolean): void {
  const { controls, skin, rank, preview, save, clearReuse, uploadFields } = composer
  for (const control of controls) control.disabled = value
  skin.disabled = value || skin.options.length <= 1
  rank.disabled = value || !skin.value
  preview.disabled = save.disabled = clearReuse.disabled = value
  composer.wizard.setBusy(value)
  for (const control of uploadFields.querySelectorAll('button')) control.disabled = value || control.dataset.boundary === 'true'
  for (const control of history.querySelectorAll('button')) control.disabled = value
}

function applyCupPublication(context: CupDraftContext, body: Record<string, unknown>): void {
  const { request, current, status, run, load, refreshCalendar } = context
  if (body.action === 'rename-published') { void renamePublishedCup(context, body); return }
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
    status.textContent = body.action === 'initialize-automatic' ? 'Next automatic Cup initialized.' :
      body.action === 'cancel-scheduled' ? 'Automatic rotation restored.' : 'Cup published.'
    await Promise.all([load(), refreshCalendar()])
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
    status.textContent = 'Cup title updated.'
    await refreshCalendar()
  })
}

async function selectedTrackExports(files: readonly HTMLInputElement[]): Promise<string[]> {
    const selected = files.map(file => file.files?.[0])
    if (selected.some(file => !file)) throw new Error('Choose three exported tracks.')
    if (selected.reduce((sum, file) => sum + (file?.size ?? 0), 0) > 1_500_000) throw new Error('The combined files exceed 1.5 MB.')
    return Promise.all(selected.map(file => {
      if (!file) throw new Error('Missing track.')
      return file.text()
    }))
}

async function reuseCupDraft(context: CupDraftContext, row: Summary): Promise<void> {
  const { state, request, current, status, run, composer } = context
  const { title, eventId, date, car, skin, rank, files, resetReview, uploadFields, clearReuse, reuseStatus, form } = composer
  await run(async () => {
    const value = await request({ action: 'open', id: row.id })
    if (!current()) return
    const source = decodeCupSummary(value)
    if (source.id !== row.id || !isCarId(source.definition.car) || source.tracks.some((track, index) => track.revision !== row.tracks[index]?.revision))
      throw new Error('The source draft changed. Refresh the draft list.')
    const exports = (value as { files?: unknown }).files
    if (!Array.isArray(exports) || exports.length !== 3 || exports.some(content => typeof content !== 'string' || !content))
      throw new Error('Missing frozen track exports.')
    state.reusedTracks = [...exports] as string[]
    title.value = source.definition.title
    eventId.value = source.definition.id
    date.value = source.definition.date
    car.value = source.definition.car
    car.dispatchEvent(new Event('change'))
    title.dispatchEvent(new Event('input'))
    const extra = source.definition.extraReward
    if (extra && [...skin.options].some(item => item.value === extra.skinId)) {
      skin.value = extra.skinId
      rank.value = String(extra.topRank)
    }
    resetReview()
    for (const file of files) file.value = ''
    uploadFields.hidden = true
    clearReuse.hidden = false
    reuseStatus.textContent = `Reusing frozen rounds: ${source.tracks.map(track => track.name).join(' · ')}`
    status.textContent = 'Choose the featured car and validate. A changed car requires a new private practice receipt before publication.'
    context.showCreate()
    form.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  })
  if (current()) { composer.wizard.show(0, false); car.focus() }
}

async function validateCupDraft(context: CupDraftContext): Promise<void> {
  const { state, request, current, status, review, run, composer } = context
  const { title, eventId, date, car, skin, rank, files, save, resetReview } = composer
  resetReview()
  status.textContent = ''
  await run(async () => {
    const tracks = state.reusedTracks ?? await selectedTrackExports(files)
    const draft = { title: title.value, eventId: eventId.value, date: date.value, car: car.value, tracks,
      ...(skin.value ? { extraReward: { skinId: skin.value, topRank: Number(rank.value) } } : {}) }
    const row = decodeCupSummary(await request({ action: 'preview', draft }))
    if (!current()) return
    state.prepared = { row, draft }
    review.replaceChildren(draftDetails(row), element('p', 'admin-muted', 'Track readiness validated. Actual test races have not been completed.'))
    save.hidden = false
    status.textContent = 'Review the exact schedule, track order and rewards before saving.'
  })
}

async function saveCupDraft(context: CupDraftContext): Promise<void> {
  const { state, request, current, status, run, load, composer: { resetReview } } = context
  const next = state.prepared
  if (!next || state.busy || !current() || !window.confirm(`Save this private Cup draft: ${next.row.definition.title}? No player will see it.`)) return
  await run(async () => {
    await request({ action: 'save', draft: next.draft, confirmed: next.row.id })
    if (!current()) return
    resetReview()
    status.textContent = 'Private draft saved.'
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


function showCupDraft(context: CupDraftContext, row: Summary): HTMLElement {
  const { state, request, current, status, run, load } = context
  const detail = draftDetails(row)
  detail.dataset.date = row.definition.date
  const readiness = element('p', 'admin-cup-readiness', '3 frozen exports validated · practice: not checked')
  const draftId = element('input', 'admin-announcement-input')
  draftId.value = row.id
  draftId.readOnly = true
  draftId.addEventListener('focus', () => draftId.select())
  detail.append(readiness, element('p', 'admin-muted', 'To test this Cup, copy the ID below, open Championship → Admin · Cup practice in the game, complete all three rounds and save the practice receipt. No track downloads or imports are needed.'), field('Private draft ID', draftId))
  const actions = element('div', 'admin-actions')
  const copyStatus = element('p', 'admin-muted')
  copyStatus.setAttribute('role', 'status')
  actions.append(button('Copy practice ID', 'admin-cup-copy-practice-id', () => {
    draftId.focus()
    draftId.select()
    if (!navigator.clipboard?.writeText) { copyStatus.textContent = 'ID selected. Use your device’s Copy action.'; return }
    void navigator.clipboard.writeText(row.id).then(() => { copyStatus.textContent = 'Practice ID copied.' }, () => {
      copyStatus.textContent = 'ID selected. Use your device’s Copy action.'
    })
  }, 'tf-menu-action'))
  actions.append(button('Reuse tracks & edit featured car', 'admin-cup-reuse-draft', () => { void reuseCupDraft(context, row) }, 'tf-menu-action'))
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
  actions.append(button('Delete draft', 'admin-cup-delete', () => {
    if (state.busy || !current() || !window.confirm(`Permanently delete private draft ${row.definition.title}?`)) return
    void run(async () => {
      await request({ action: 'delete', id: row.id, confirmed: row.id })
      if (current()) { status.textContent = 'Draft deleted.'; await load() }
    })
  }, 'tf-menu-action button-danger'))
  const preflight = element('div', 'admin-cup-review')
  actions.append(button('Check publication readiness', 'admin-cup-preflight', () => { void run(async () => {
    preflight.replaceChildren()
    const value = await request({ action: 'publication-preview', id: row.id })
    if (current()) {
      const result = publicationPreview(value, row.id, body => applyCupPublication(context, body))
      preflight.replaceChildren(result)
      if (value && typeof value === 'object' && 'practiceRecorded' in value)
        readiness.textContent = value.practiceRecorded === true ? '3 frozen rounds · practice recorded' : '3 frozen exports validated · practice: not recorded'
    }
  }) }, 'tf-menu-action'))
  actions.append(button('Check practice receipt', 'admin-cup-practice-receipt', () => { void run(async () => {
    const value = await request({ action: 'practice-receipt', id: row.id })
    if (!current()) return
    if (!value || typeof value !== 'object' || !('receipt' in value)) throw new Error('Invalid practice receipt response.')
    if (value.receipt === null) { readiness.textContent = '3 frozen exports validated · practice: not recorded'; return }
    if (typeof value.receipt !== 'object' || !('draftId' in value.receipt) || value.receipt.draftId !== row.id ||
        !('recordedAt' in value.receipt) || typeof value.receipt.recordedAt !== 'number' || !Number.isFinite(value.receipt.recordedAt))
      throw new Error('Invalid practice receipt response.')
    readiness.textContent = `3 frozen rounds · practice recorded ${new Date(value.receipt.recordedAt).toLocaleString()}`
  }) }, 'tf-menu-action'))
  detail.append(actions, copyStatus, preflight, exports)
  return detail
}
