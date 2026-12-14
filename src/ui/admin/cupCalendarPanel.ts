import { decodeAdminCupCalendar, type AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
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
  open: 'Scheduled · editable',
  locked: 'Results locked',
  closed: 'Closed',
} as const

function slotCard(slot: AdminCupCalendarSlot, active: boolean, duplicate: boolean, selectDate: (date: string) => void, cancel?: () => void): HTMLElement {
  const { configuration, admission } = slot
  const cup = configuration.snapshot
  const date = new Date(cup.startsAt).toISOString().slice(0, 10)
  const card = createUiSurface('article', 'admin-calendar-slot', 'dense')
  card.dataset.featuredCar = cup.car
  const heading = element('div', 'admin-calendar-heading')
  heading.append(element('p', 'admin-kicker', active ? 'CURRENT CUP' : date + ' · UTC'),
    adminStatus(active && admission === 'open' ? 'Active · editable' : labels[admission], admission === 'locked' ? 'attention' : 'neutral'))
  card.append(heading, element('h3', '', cup.title),
    element('p', 'admin-car', CAR_SPECS[cup.car].name + ' · ' + cup.trackIds.length + ' rounds'),
    element('p', 'admin-muted', 'Starts ' + new Date(configuration.effectiveWindow?.startsAt ?? cup.startsAt).toISOString().slice(0, 16).replace('T', ' · ') + ' UTC'),
    element('p', 'admin-muted', 'Ends ' + new Date(configuration.effectiveWindow?.endsAt ?? cup.endsAt).toISOString().slice(0, 16).replace('T', ' · ') + ' UTC'),
    element('p', 'admin-muted', 'Racer cards · Top 3 Legendary' + (cup.extraReward ? ' · ' + VEHICLE_SKINS[cup.extraReward.skinId].label : '')))
  if (duplicate) card.append(element('p', 'admin-calendar-warning', 'Same featured car as the previous week.'))
  if (admission === 'legacy') card.append(element('p', 'admin-muted', 'Active legacy event cannot be safely replaced yet.'))
  if (admission === 'open' || (!active && admission === 'automatic')) card.append(button(active ? 'Prepare replacement draft' : 'Prepare private draft', 'admin-cup-calendar-draft', () => selectDate(date), 'tf-menu-action'))
  if (cancel) card.append(button('Cancel scheduled Cup', 'admin-cup-cancel', cancel, 'tf-menu-action button-danger'))
  return card
}

function cancellationAction(slot: AdminCupCalendarSlot, policy: CupPublicationPolicy | null | undefined,
  cancel: ((body: Record<string, unknown>) => void) | undefined): (() => void) | undefined {
  if (!slot.cancelAvailable || !policy || !cancel) return undefined
  const { revision, snapshot } = slot.configuration
  return () => {
    if (confirmCupRelease(policy, 'Cancel ' + snapshot.title + ' and restore the automatic rotation?'))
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
  async function refresh() {
    const token = ++generation
    grid.replaceChildren()
    setup.replaceChildren()
    status.textContent = 'Loading calendar…'
    try {
      const calendar = decodeAdminCupCalendar(await request())
      if (!calendar) throw new Error('Invalid calendar response.')
      if (!current() || token !== generation) return
      const cards = calendar.slots.map((slot, index) => slotCard(slot, index === 0,
        calendar.slots[index - 1]?.configuration.snapshot.car === slot.configuration.snapshot.car, selectDate,
        cancellationAction(slot, calendar.releasePolicy, cancel)))
      grid.replaceChildren(...cards)
      const upcoming = calendar.slots[1]
      if (advance && upcoming?.admission === 'open') {
        setup.append(createCupAdvancePanel(advance, current, calendar.currentWeek, async message => {
          await refresh()
          if (current()) status.textContent = message
        }))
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
      status.textContent = calendar.releasePolicy ? 'Publishing requires verified practice and release confirmation.' :
        'Publication unavailable until compatible minimum versions are enforced for released clients.'
    } catch (error) {
      if (current() && token === generation) status.textContent = error instanceof Error ? error.message : 'Calendar unavailable.'
    }
  }
  return { element: panel, refresh }
}
