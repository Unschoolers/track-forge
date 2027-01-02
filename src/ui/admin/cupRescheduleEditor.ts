import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import type { CupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { button, element } from '@/ui/dom'
import { confirmCupRelease } from './cupPublicationPreview'
import type { CupAdvanceRequest } from './cupAdvancePanel'

const DAY_MS = 86_400_000
function utcDate(value: number) { return new Date(value).toISOString().slice(0, 10) }

export function createCupRescheduleEditor(slot: AdminCupCalendarSlot, previous: AdminCupCalendarSlot,
  policy: CupPublicationPolicy, request: CupAdvanceRequest, completed: (message: string) => Promise<void>): HTMLElement {
  const selected = slot.configuration, prior = previous.configuration
  const start = selected.effectiveWindow?.startsAt ?? selected.snapshot.startsAt
  const priorStart = prior.effectiveWindow?.startsAt ?? prior.snapshot.startsAt
  const details = element('details')
  const input = element('input', 'admin-announcement-input')
  input.type = 'date'
  input.min = utcDate((Math.floor(priorStart / DAY_MS) + 1) * DAY_MS)
  input.max = utcDate(Math.ceil(start / DAY_MS) * DAY_MS - DAY_MS)
  input.value = input.max
  const label = element('label', 'admin-announcement-field', 'Earlier start date (UTC)')
  label.append(input)
  const submit = button('Move Cup earlier', 'admin-cup-reschedule', () => { void apply() }, 'tf-menu-action button-danger')
  const note = element('p', 'admin-muted', 'Shortens the preceding future Cup and shifts every following Cup. The current Cup and certifications stay unchanged.')
  details.append(element('summary', '', 'Edit schedule date'), label, note, submit)
  async function apply() {
    const startsAt = Date.parse(`${input.value}T00:00:00Z`)
    if (!Number.isSafeInteger(startsAt) || startsAt <= priorStart || startsAt >= start || submit.disabled) return
    if (!await confirmCupRelease(policy, `Move ${cupDisplayTitle(selected)} to ${utcDate(startsAt)} UTC? All following dates shift earlier.`)) return
    submit.disabled = true
    try {
      await request({ action: 'reschedule-published', confirmed: true, week: selected.snapshot.week, revision: selected.revision,
        precedingRevision: prior.revision, expectedStart: start, startsAt, releasePolicy: policy, releaseVerified: true })
      await completed('Published Cup dates updated. Existing certificates remain valid.')
    } catch (error) {
      await completed(error instanceof Error ? error.message : 'Cup reschedule unavailable. Refresh the calendar.')
    } finally { submit.disabled = false }
  }
  return details
}
