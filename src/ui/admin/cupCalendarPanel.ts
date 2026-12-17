import { decodeAdminCupCalendar, type AdminCupCalendar, type AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle, validCupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { createCupEndEditor } from './cupEndEditor'
import { confirmCupRelease } from './cupPublicationPreview'
import { createCupAdvancePanel, type CupAdvanceRequest } from './cupAdvancePanel'
import type { CupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { CAR_SPECS } from '@/domain/config'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { button, createUiSurface, element } from '@/ui/dom'
import { adminStatus } from './adminComponents'
import './cupCalendar.css'

const labels = {
  legacy: 'Active · bundled',
  automatic: 'Automatic rotation',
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

function appendSlotActions(card: HTMLElement, slot: AdminCupCalendarSlot, active: boolean, selectDate: (date: string) => void, cancel?: () => void): void {
  const { admission, configuration } = slot
  if (admission === 'legacy') card.append(element('p', 'admin-muted', 'Active legacy event cannot be safely replaced yet.'))
  if (admission === 'unpublished') card.append(element('p', 'admin-muted', 'Forecast only. Competition is not published.'))
  const editable = admission === 'open' && !slot.verification
  const futureDraft = !active && (admission === 'automatic' || admission === 'unpublished')
  if (editable || futureDraft) {
    const date = new Date(configuration.snapshot.startsAt).toISOString().slice(0, 10)
    card.append(button(active ? 'Prepare replacement draft' : 'Prepare private draft', 'admin-cup-calendar-draft', () => selectDate(date), 'tf-menu-action'))
  }
  if (cancel) card.append(button('Cancel scheduled Cup', 'admin-cup-cancel', cancel, 'tf-menu-action button-danger'))
}

function slotCard(slot: AdminCupCalendarSlot, active: boolean, duplicate: boolean, selectDate: (date: string) => void, cancel?: () => void): HTMLElement {
  const { configuration, admission } = slot
  const cup = configuration.snapshot
  const card = createUiSurface('article', 'admin-calendar-slot', 'dense')
  card.dataset.featuredCar = cup.car
  const heading = element('div', 'admin-calendar-heading')
  heading.append(element('p', 'admin-kicker', active ? 'CURRENT CUP' : `${new Date(configuration.effectiveWindow?.startsAt ?? cup.startsAt).toISOString().slice(0, 10)} · UTC`),
    adminStatus(active && admission === 'open' ? 'Active · editable' : labels[admission], admission === 'locked' ? 'attention' : 'neutral'))
  card.append(heading, element('h3', '', cupDisplayTitle(configuration)),
    element('p', 'admin-car', `${CAR_SPECS[cup.car].name} · ${cup.trackIds.length} rounds`),
    element('p', 'admin-muted', `Starts ${new Date(configuration.effectiveWindow?.startsAt ?? cup.startsAt).toISOString().slice(0, 16).replace('T', ' · ')} UTC`),
    element('p', 'admin-muted', `Ends ${new Date(configuration.effectiveWindow?.endsAt ?? cup.endsAt).toISOString().slice(0, 16).replace('T', ' · ')} UTC`),
    element('p', 'admin-muted', `Racer cards · Top 3 Legendary${cup.extraReward ? ` · ${VEHICLE_SKINS[cup.extraReward.skinId].label}` : ''}`))
  appendVerification(card, slot.verification)
  if (duplicate) card.append(element('p', 'admin-calendar-warning', 'Same featured car as the previous week.'))
  appendSlotActions(card, slot, active, selectDate, cancel)
  return card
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

export function createCupCalendarPanel(request: () => Promise<unknown>, current: () => boolean, selectDate: (date: string) => void, cancel?: (body: Record<string, unknown>) => void, advance?: CupAdvanceRequest) {
  const panel = createUiSurface('section', 'admin-cup-section admin-calendar', 'dense')
  const status = element('p', 'admin-muted', 'Loading calendar…')
  status.setAttribute('role', 'status')
  const grid = element('div', 'admin-calendar-grid')
  const setup = element('div', 'admin-actions')
  panel.append(element('h2', '', 'Cup calendar'), element('p', 'admin-muted', 'Current week + seven upcoming weeks. Private drafts do not change the live calendar.'), status, setup, grid)
  let generation = 0
  async function completed(message: string) {
    await refresh()
    if (current()) status.textContent = message
  }
  function renderScheduleActions(calendar: AdminCupCalendar) {
    const upcoming = calendar.slots[1]
    const active = calendar.slots[0]
    if (advance && active && calendar.endEditAvailable) {
      setup.append(createCupEndEditor(active.configuration, upcoming?.configuration, calendar.endEditPolicy, { request: advance, current, completed }))
    }
    if (advance && !active?.configuration.calendarAdjusted && upcoming?.admission === 'open' && !calendar.endEditAvailable) {
      setup.append(createCupAdvancePanel(advance, current, calendar.currentWeek, completed))
    }
    if (upcoming?.admission === 'automatic' && calendar.releasePolicy && cancel) {
      const policy = calendar.releasePolicy
      const { snapshot, revision } = upcoming.configuration
      setup.append(button('Initialize automatic next Cup', 'admin-cup-initialize', () => {
        if (confirmCupRelease(policy, 'Initialize the next automatic Cup and continue server-managed weekly scheduling?'))
          cancel({ action: 'initialize-automatic', week: snapshot.week, confirmed: revision,
            releasePolicy: policy, releaseVerified: true })
      }, 'tf-menu-action tf-menu-action--primary'))
    }
  }
  async function refresh() {
    const token = ++generation
    grid.replaceChildren()
    setup.replaceChildren()
    status.textContent = 'Loading calendar…'
    try {
      const calendar = decodeAdminCupCalendar(await request())
      if (!calendar) throw new Error('Invalid calendar response.')
      if (!current() || token !== generation) return
      const cards = calendar.slots.map((slot, index) => {
        const card = slotCard(slot, index === 0, calendar.slots[index - 1]?.configuration.snapshot.car === slot.configuration.snapshot.car,
          selectDate, cancellationAction(slot, calendar.releasePolicy, cancel))
        const rename = renameEditor(slot, cancel)
        if (rename) card.append(rename)
        return card
      })
      grid.replaceChildren(...cards)
      renderScheduleActions(calendar)
      status.textContent = calendar.releasePolicy ? 'Publishing requires verified practice and release confirmation.' :
        'Publication unavailable until compatible minimum versions are enforced for released clients.'
    } catch (error) {
      if (current() && token === generation) status.textContent = error instanceof Error ? error.message : 'Calendar unavailable.'
    }
  }
  return { element: panel, refresh }
}
