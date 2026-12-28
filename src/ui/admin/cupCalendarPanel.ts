import { cupWeekPicker } from './cupWeekPicker'
import { populateRacerChoices } from './contentStudio/racerChoices'
import { racerRef, type RacerRecord } from '@/domain/contentStudio/racers'
import type { RacerClient } from './contentStudio/racerClient'
import { decodeAdminCupCalendar, type AdminCupCalendar, type AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle, cupExtraReward, validCupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { createCupRescheduleEditor } from './cupRescheduleEditor'
import { createCupEndEditor } from './cupEndEditor'
import { confirmCupRelease, releasePolicyLabel } from './cupPublicationPreview'
import { createCupAdvancePanel, type CupAdvanceRequest } from './cupAdvancePanel'
import type { CupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { createCupScheduleArt } from './cupScheduleArt'
import { createCupLegendaryArtwork, type CupArtworkClient } from './cupLegendaryArtwork'
import { cupScheduleSummary, scheduleState } from './cupScheduleSummary'
import { createCupRoutes, type PreviewRequest } from './homeCoursePreviews'
import { createCupSkinChoices, type CupSkinChoices, type SkinChoice } from './contentStudio/cupSkinChoices'
import { button, createUiSurface, element } from '@/ui/dom'
import { adminStatus } from './adminComponents'
import { adminTime } from './adminTime'
import './cupCalendar.css'

const labels = {
  legacy: 'Active · bundled',
  automatic: 'Automatic forecast',
  unpublished: 'Awaiting publication',
  open: 'Scheduled · editable',
  locked: 'Results locked',
  closed: 'Closed',
} as const

function appendVerification(card: HTMLElement, verification: AdminCupCalendarSlot['verification']): void {
  if (!verification) return
  const { pending, closure } = verification
  card.append(adminStatus(closure === 'frozen' ? 'Standings frozen' : closure === 'finalizing' ? 'Finalizing verified results' : 'Verified admission',
    pending > 0 ? 'attention' : 'neutral'), element('p', 'admin-muted', `${pending} accepted proof${pending === 1 ? '' : 's'} awaiting resolution`))
}

const calendarDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const calendarTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })

function dateLabel(time: number): string {
  return `${calendarDate.format(time)} · ${calendarTime.format(time)} UTC`
}

function appendSlotActions(card: HTMLElement, slot: AdminCupCalendarSlot, active: boolean, selectDate: (date: string) => void, cancel?: () => void): void {
  const { admission, configuration } = slot
  if (admission === 'legacy') card.append(element('p', 'admin-muted', 'Active legacy event cannot be safely replaced yet.'))
  if (admission === 'unpublished') card.append(element('p', 'admin-muted', active
    ? 'Forecast only. Competition is not published.'
    : 'Forecast only. Leave this week unpublished to use three Classic or Curated tracks, the featured car and standard rewards. Auto-scheduling starts five minutes before the Cup.'))
  const editable = admission === 'open' && !slot.verification
  const futureDraft = !active && (admission === 'automatic' || admission === 'unpublished')
  if (editable || futureDraft) {
    const date = new Date(configuration.snapshot.startsAt).toISOString().slice(0, 10)
    card.append(button(active ? 'Prepare replacement draft' : 'Prepare private draft', 'admin-cup-calendar-draft', () => selectDate(date), 'tf-menu-action'))
  }
  if (cancel) card.append(button('Cancel scheduled Cup', 'admin-cup-cancel', cancel, 'tf-menu-action button-danger'))
}

function slotDetails(slot: AdminCupCalendarSlot, skins: CupSkinChoices, preview?: PreviewRequest) {
  const { configuration } = slot
  const window = configuration.effectiveWindow ?? configuration.snapshot
  const group = element('div', 'admin-calendar-inspect')
  const details = element('details')
  details.append(element('summary', '', 'Times & rewards'))
  for (const [label, value] of [['Starts', window.startsAt], ['Ends', window.endsAt]] as const) {
    const date = element('div', 'admin-calendar-date')
    date.append(element('span', 'admin-kicker', label), adminTime(value))
    details.append(date)
  }
  const extra = cupExtraReward(configuration)
  const racer = slot.racerReward ?? configuration.racerReward
  details.append(element('p', '', racer ? `${racer.label} racer cards · Top 3 Legendary` : 'Top 3 · Legendary racer cards'))
  if (extra) details.append(element('p', '', `Top ${extra.topRank}: ${skins.label(extra.skinId)}`))
  details.append(element('p', 'admin-muted', labels[slot.admission]))
  appendVerification(details, slot.verification)
  group.append(details, createCupRoutes(configuration, preview, 'Tracks & rules'))
  return group
}

type CalendarOptions = {
  skins?: CupSkinChoices
  advance?: CupAdvanceRequest
  racerClient?: Pick<RacerClient, 'listRacers'> & Partial<Pick<RacerClient, 'readAsset'>>
  artworkClient?: CupArtworkClient | undefined
  preview?: PreviewRequest
  onCalendar?: (calendar?: AdminCupCalendar) => void
}

function slotCard(slot: AdminCupCalendarSlot, active: boolean, duplicate: boolean, art: HTMLElement,
  actions: { selectDate: (date: string) => void; cancel: (() => void) | undefined; skins: CupSkinChoices; preview: PreviewRequest | undefined }) {
  const { snapshot } = slot.configuration
  const card = element('details', 'admin-calendar-slot')
  card.dataset.week = String(snapshot.week)
  card.open = active
  card.dataset.featuredCar = snapshot.car
  card.dataset.current = String(active)
  const heading = element('summary', 'admin-calendar-heading')
  heading.append(cupScheduleSummary(slot, active, art, actions.skins.label, 'cup'))
  if (duplicate) heading.append(element('span', 'admin-calendar-warning', 'Same featured car as the previous week.'))
  card.append(heading, slotDetails(slot, actions.skins, actions.preview))
  appendSlotActions(card, slot, active, actions.selectDate, actions.cancel)
  return card
}

function calendarSummary(calendar: AdminCupCalendar) {
  const states = new Map<string, number>()
  for (const slot of calendar.slots) {
    const state = scheduleState(slot, slot.configuration.snapshot.week === calendar.currentWeek)
    const label = state === 'Automatic forecast' || state === 'Unpublished' ? 'forecast' : state.toLowerCase()
    states.set(label, (states.get(label) ?? 0) + 1)
  }
  return [...states].sort(([a], [b]) => Number(a === 'forecast') - Number(b === 'forecast'))
    .map(([label, count]) => `${count} ${label}${label === 'forecast' && count !== 1 ? 's' : ''}`).join(' · ')
}

function renameEditor(slot: AdminCupCalendarSlot, apply: ((body: Record<string, unknown>) => void) | undefined): HTMLElement | undefined {
  if (!apply || slot.admission === 'legacy' || slot.admission === 'automatic' || slot.admission === 'unpublished') return
  const configuration = slot.configuration
  const expectedTitle = cupDisplayTitle(configuration)
  const details = element('details')
  const input = element('input', 'admin-announcement-input')
  input.value = expectedTitle
  input.maxLength = 80
  const label = element('label', 'admin-announcement-field', 'Correct title')
  label.append(input)
  const save = button('Save title', 'admin-cup-rename', () => {
    const title = input.value.trim()
    if (!validCupDisplayTitle(title) || title === expectedTitle) return
    if (window.confirm(`Change Cup title to ${title}? Results and practice stay intact.`))
      apply({ action: 'rename-published', week: configuration.snapshot.week, revision: configuration.revision, expectedTitle, title })
  }, 'tf-menu-action')
  save.disabled = true
  input.addEventListener('input', () => {
    save.disabled = !validCupDisplayTitle(input.value.trim()) || input.value.trim() === expectedTitle
  })
  details.append(element('summary', '', 'Edit title'), label, save)
  return details
}

function appendRewardEditor(card: HTMLElement, slot: AdminCupCalendarSlot, apply: (body: Record<string, unknown>) => void, current: () => boolean, available: readonly SkinChoice[]): void {
  const configuration = slot.configuration
  const expectedReward = cupExtraReward(configuration) ?? null
  if (!available.length && !expectedReward) return
  const details = element('details')
  const skin = element('select', 'admin-announcement-input')
  skin.setAttribute('aria-label', 'Optional extra vehicle skin')
  const none = element('option', '', 'No extra vehicle skin')
  none.value = ''
  skin.append(none)
  for (const { id, label } of available) {
    const option = element('option', '', label)
    option.value = id
    skin.append(option)
  }
  if (expectedReward && !available.some(item => item.id === expectedReward.skinId)) {
    const existing = element('option', '', 'Current skin · unavailable in catalog')
    existing.value = expectedReward.skinId
    skin.append(existing)
  }
  skin.value = expectedReward?.skinId ?? ''
  const rank = element('select', 'admin-announcement-input')
  rank.setAttribute('aria-label', 'Extra skin placement')
  for (const value of [1, 2, 3]) {
    const option = element('option', '', `Top ${value}`)
    option.value = String(value)
    rank.append(option)
  }
  rank.value = String(expectedReward?.topRank ?? 3)
  const save = button('Save rewards', 'admin-cup-edit-reward', () => {
    const reward = skin.value ? { skinId: skin.value, topRank: Number(rank.value) } : null
    if (!current() || save.disabled) return
    if (window.confirm('Update the scheduled Cup reward? Competition rules stay unchanged.'))
      apply({ action: 'edit-podium-reward', week: configuration.snapshot.week, revision: configuration.revision, expectedReward, reward, confirmed: true })
  }, 'tf-menu-action')
  const update = () => { rank.disabled = !skin.value; save.disabled = skin.value === (expectedReward?.skinId ?? '') && (!skin.value || Number(rank.value) === expectedReward?.topRank) }
  skin.addEventListener('change', update)
  rank.addEventListener('change', update)
  const skinLabel = element('label', 'admin-announcement-field', 'Optional vehicle skin')
  const rankLabel = element('label', 'admin-announcement-field', 'Podium placement')
  skinLabel.append(skin)
  rankLabel.append(rank)
  details.append(element('summary', '', 'Edit rewards'), skinLabel, rankLabel, save)
  update()
  card.append(details)
}

function racerEditor(slot: AdminCupCalendarSlot, apply: (body: Record<string, unknown>) => void, current: () => boolean, client: Pick<RacerClient, 'listRacers'>): HTMLElement {
  const details = element('details')
  const select = element('select', 'admin-announcement-input')
  select.setAttribute('aria-label', 'Scheduled racer reward')
  const status = element('p', 'admin-muted', 'Loading racers…')
  const expectedRacer = slot.racerReward ?? null
  let racers: readonly RacerRecord[] = []
  const save = button('Save racer reward', 'admin-cup-edit-racer', () => {
    if (!current() || save.disabled) return
    const selected = racers.find(item => `${item.definition.id}:${item.revision}` === select.value)
    const racerReward = selected ? racerRef(selected) : null
    if (window.confirm('Update the scheduled racer reward? Competition rules stay unchanged.'))
      apply({ action: 'edit-racer-reward', week: slot.configuration.snapshot.week, revision: slot.configuration.revision, confirmed: true, expectedRacer, racerReward })
  }, 'tf-menu-action')
  save.disabled = true
  select.addEventListener('change', () => { save.disabled = select.value === (expectedRacer ? `${expectedRacer.id}:${expectedRacer.revision}` : '') })
  details.append(element('summary', '', 'Edit racer reward'), select, status, save)
  void client.listRacers().then(items => {
    if (!current()) return
    racers = populateRacerChoices(select, items)
    if (expectedRacer && !racers.some(item => item.definition.id === expectedRacer.id && item.revision === expectedRacer.revision)) {
      const existing = element('option', '', `${expectedRacer.label} (current revision)`); existing.value = `${expectedRacer.id}:${expectedRacer.revision}`; select.append(existing)
    }
    select.value = expectedRacer ? `${expectedRacer.id}:${expectedRacer.revision}` : ''
    status.textContent = ''
  }).catch(error => { if (current()) status.textContent = error instanceof Error ? error.message : 'Could not load racers.' })
  return details
}

function cancellationAction(slot: AdminCupCalendarSlot, policy: CupPublicationPolicy | null | undefined,
  cancel: ((body: Record<string, unknown>) => void) | undefined): (() => void) | undefined {
  if (!slot.cancelAvailable || !policy || !cancel) return undefined
  const { revision, snapshot } = slot.configuration
  return () => {
    if (confirmCupRelease(policy, `Cancel ${cupDisplayTitle(slot.configuration)} and restore the automatic rotation?`))
      cancel({ action: 'cancel-scheduled', week: snapshot.week, revision, confirmed: revision,
        releasePolicy: policy, releaseVerified: true })
  }
}

function automaticRotationControl(slot: AdminCupCalendarSlot, policy: CupPublicationPolicy, current: () => boolean,
  apply: (body: Record<string, unknown>) => void): HTMLElement {
  const container = element('div', 'admin-calendar-rotation')
  const { snapshot, revision } = slot.configuration
  const dialog = element('dialog', 'admin-calendar-confirm')
  const content = createUiSurface('div', 'admin-calendar-confirm-content', 'dense')
  dialog.setAttribute('aria-label', 'Enable automatic Cup scheduling')
  const open = button('Enable automatic Cup scheduling', 'admin-cup-initialize', () => {
    if (!current()) return
    dialog.showModal()
    back.focus()
  }, 'tf-menu-action button-danger')
  const back = button('Keep current schedule', 'admin-cup-initialize-back', () => dialog.close(), 'tf-menu-action')
  const confirm = button('Enable automatic scheduling', 'admin-cup-initialize-confirm', () => {
    if (!dialog.open || !current()) return
    dialog.close()
    apply({ action: 'initialize-automatic', week: snapshot.week, confirmed: revision,
      releasePolicy: policy, releaseVerified: true })
  }, 'tf-menu-action button-danger')
  dialog.addEventListener('close', () => { if (current()) open.focus() })
  const actions = element('div', 'admin-calendar-confirm-actions')
  actions.append(back, confirm)
  content.append(element('h3', '', 'Enable automatic Cup scheduling?'),
    element('p', '', `${cupDisplayTitle(slot.configuration)} · ${dateLabel(slot.configuration.effectiveWindow?.startsAt ?? snapshot.startsAt)}`),
    element('p', '', 'This saves the next forecast to the live calendar and allows the server to prepare future Cups automatically. Existing Cup results and scheduled selections are preserved.'),
    element('p', 'admin-muted', `Required client versions: ${releasePolicyLabel(policy)}.`),
    element('p', 'admin-muted', 'By confirming, you verify that historical migration and compatible-device testing are complete.'),
    actions)
  dialog.append(content)
  container.append(element('h3', '', 'Automatic rotation'),
    element('p', 'admin-muted', 'The next Cup is a forecast. Enable server-managed scheduling only after release and migration checks are complete.'), open, dialog)
  return container
}

function showAdvance(calendar: AdminCupCalendar) {
  return calendar.advanceAvailable || (!calendar.slots[0]?.configuration.calendarAdjusted &&
    calendar.slots[1]?.admission === 'open' && !calendar.endEditAvailable)
}

function renderScheduleActions(calendar: AdminCupCalendar, setup: HTMLElement, actions: {
  advance: CupAdvanceRequest | undefined
  cancel: ((body: Record<string, unknown>) => void) | undefined
  current: () => boolean
  calendarCurrent: () => boolean
  completed: (message: string) => Promise<void>
}) {
  const { advance, cancel, current, completed } = actions
  const [active, upcoming] = calendar.slots
  if (advance && active && calendar.endEditAvailable) {
    setup.append(createCupEndEditor(active.configuration, upcoming?.configuration, calendar.endEditPolicy, { request: advance, current, completed }))
  }
  if (advance && showAdvance(calendar)) {
    setup.append(createCupAdvancePanel(advance, current, calendar.currentWeek, completed))
  }
  if (upcoming?.admission === 'automatic' && calendar.releasePolicy && cancel) {
    setup.append(automaticRotationControl(upcoming, calendar.releasePolicy, actions.calendarCurrent, cancel))
  }
}

function previousCalendarEntry(host: HTMLElement, selectWeek: (week: number) => void) {
  let expanded = false
  let card: HTMLDetailsElement | undefined
  return {
    reset() {
      expanded = card?.open ?? expanded
      card = undefined
      host.replaceChildren()
    },
    render(next: HTMLDetailsElement) {
      card = next
      card.open = expanded
      host.append(element('h3', '', 'Previous Cup'), card)
    },
    reveal(week: number) {
      if (card?.dataset.week !== String(week)) { selectWeek(week); return }
      card.open = true
      card.querySelector('summary')?.focus({ preventScroll: true })
      card.scrollIntoView({ block: 'nearest' })
    },
  }
}

function calendarLayout() {
  const panel = createUiSurface('section', 'admin-cup-section admin-calendar', 'dense')
  const status = element('p', 'admin-muted', 'Loading calendar…')
  status.setAttribute('role', 'status')
  const grid = element('div', 'admin-calendar-grid')
  const operations = element('details', 'admin-calendar-operations')
  const setup = element('div', 'admin-calendar-operation-list')
  operations.append(element('summary', '', 'Live schedule controls'), setup)
  operations.hidden = true
  const weeks = cupWeekPicker(grid)
  const { summary } = weeks
  const guidance = element('p', 'admin-muted')
  const previous = element('div', 'admin-calendar-previous')
  panel.append(weeks.header, status, weeks.nav, grid, previous, guidance, operations)
  return { panel, status, operations, setup, weeks, summary, guidance, previous }
}

export function createCupCalendarPanel(request: () => Promise<unknown>, current: () => boolean, selectDate: (date: string) => void, cancel?: (body: Record<string, unknown>) => void, options: CalendarOptions = {}) {
  const { advance, racerClient, skins = createCupSkinChoices() } = options
  const { panel, status, operations, setup, weeks, summary, guidance, previous } = calendarLayout()
  const previousEntry = previousCalendarEntry(previous, weeks.reveal)
  let generation = 0
  async function completed(message: string) {
    await refresh()
    if (current()) status.textContent = message
  }
  function calendarCards(calendar: AdminCupCalendar, token: number) {
    let racerList: ReturnType<RacerClient['listRacers']> | undefined
    const racers = racerClient ? { listRacers: () => racerList ??= racerClient.listRacers() } : undefined
    const art = createCupScheduleArt(racerClient?.readAsset ? { readAsset: racerClient.readAsset } : undefined)
    const valid = () => current() && token === generation
    function legendaryArtwork(card: HTMLElement, slot: AdminCupCalendarSlot) {
      const editor = cancel && createCupLegendaryArtwork(slot, options.artworkClient, cancel, valid)
      if (editor) card.append(editor)
    }
    if (calendar.previousSlot) {
      const slot = calendar.previousSlot
      const card = slotCard(slot, false, false, art(slot), { selectDate, skins, preview: options.preview, cancel: undefined })
      legendaryArtwork(card, slot)
      previousEntry.render(card)
    }
    function rewards(card: HTMLElement, slot: AdminCupCalendarSlot) {
      if (!cancel || slot.admission !== 'open') return
      if (slot.rewardEditAvailable) appendRewardEditor(card, slot, cancel, valid, skins.forCar(slot.configuration.snapshot.car))
      if ((slot.racerEditAvailable ?? slot.rewardEditAvailable) && racers) card.append(racerEditor(slot, cancel, valid, racers))
    }
    return calendar.slots.map((slot, index) => {
      const previous = calendar.slots[index - 1]
      const duplicate = previous?.configuration.snapshot.car === slot.configuration.snapshot.car
      const card = slotCard(slot, index === 0, duplicate, art(slot),
        { selectDate, skins, preview: options.preview, cancel: cancellationAction(slot, calendar.releasePolicy, cancel) })
      const rename = index === 0 && slot.verification && slot.configuration.calendarAdjusted ? undefined : renameEditor(slot, cancel)
      if (rename) card.append(rename)
      legendaryArtwork(card, slot)
      if (index > 0) rewards(card, slot)
      if (slot.rescheduleAvailable && previous && calendar.endEditPolicy && advance)
        card.append(createCupRescheduleEditor(slot, previous, calendar.endEditPolicy, advance, completed))
      return card
    })
  }
  async function refresh() {
    const token = ++generation
    options.onCalendar?.()
    weeks.reset()
    summary.textContent = guidance.textContent = ''
    setup.replaceChildren()
    previousEntry.reset()
    operations.hidden = true
    operations.open = false
    status.textContent = 'Loading calendar…'
    try {
      const calendar = decodeAdminCupCalendar(await request())
      if (!calendar) throw new Error('Invalid calendar response.')
      if (!current() || token !== generation) return
      weeks.render(calendar, calendarCards(calendar, token))
      options.onCalendar?.(calendar)
      renderScheduleActions(calendar, setup, { advance, cancel, current, calendarCurrent: () => current() && token === generation, completed })
      operations.hidden = !setup.childElementCount
      summary.textContent = calendarSummary(calendar)
      guidance.textContent = 'Private drafts won’t change the live schedule. Custom Cup publication requires verified practice.'
      status.textContent = calendar.releasePolicy ? '' : 'Publishing is locked until minimum app versions are enforced.'
    } catch (error) {
      if (current() && token === generation) status.textContent = error instanceof Error ? error.message : 'Calendar unavailable.'
    }
  }
  return { element: panel, refresh, revealWeek: previousEntry.reveal }
}
