import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import type { CupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { CUP_END_EDIT_BUFFER_MS, shortenCupWindow } from '@/domain/race/cupCalendarAdjustment'
import { confirmCupRelease } from './cupPublicationPreview'
import type { CupAdvanceRequest } from './cupAdvancePanel'
import { button, element, createUiSurface } from '@/ui/dom'

const DAY = 86400000
function date(time: number) { return new Date(time).toISOString().slice(0, 10) }
export function createCupEndEditor(configuration: WeeklyCupConfiguration, next: WeeklyCupConfiguration | undefined,
  policy: CupPublicationPolicy | null | undefined, { request, current, completed }: {
    request: CupAdvanceRequest
    current: () => boolean
    completed: (message: string) => Promise<void>
  }): HTMLElement {
  const panel = createUiSurface('section', 'admin-cup-review', 'dense')
  const window = configuration.effectiveWindow ?? configuration.snapshot
  const anchor = { week: configuration.snapshot.week, revision: configuration.revision, startsAt: window.startsAt, endsAt: window.endsAt }
  const heading = element('h3', '', 'Edit active Cup end date')
  panel.append(heading, element('p', 'admin-muted', `Shorten ${cupDisplayTitle(configuration)} without changing its results or practiced tracks. All future Cups shift by the same amount.`))
  if (!policy || !next || next.source !== 'published') {
    panel.append(element('p', 'admin-muted', !policy ? 'Publish the calendar-compatible APK and EXE first.' : 'Initialize or publish the next Cup first.'))
    return panel
  }
  const nextTitle = cupDisplayTitle(next)
  const input = element('input', 'admin-announcement-input')
  input.type = 'date'
  input.min = date(Math.ceil((Date.now() + CUP_END_EDIT_BUFFER_MS) / DAY) * DAY)
  input.max = date(window.endsAt - DAY)
  input.value = date(Math.max(Date.parse(input.min), window.endsAt - 7 * DAY))
  const label = element('label', 'admin-announcement-field', 'New end date · 00:00 UTC')
  label.append(input)
  const preview = element('p', 'admin-muted')
  preview.setAttribute('role', 'status')
  let busy = false
  const save = button('Save end date', 'admin-cup-edit-end', () => { void apply() }, 'tf-menu-action tf-menu-action--primary')
  function selectedEnd() {
    const endsAt = Date.parse(`${input.value}T00:00:00Z`)
    return shortenCupWindow([], anchor, endsAt, Date.now()) ? endsAt : undefined
  }
  function update() {
    const end = selectedEnd()
    save.disabled = busy || end === undefined
    preview.textContent = end === undefined ? 'Choose a future date before the current end.' :
      `${nextTitle} starts ${date(end)} at 00:00 UTC. Subsequent Cups keep seven-day durations.`
  }
  async function apply() {
    const end = selectedEnd()
    if (busy || end === undefined || !policy || !current()) return
    if (!confirmCupRelease(policy, `End ${cupDisplayTitle(configuration)} on ${date(end)} at 00:00 UTC and shift all later Cups?`)) return
    busy = input.disabled = true
    update()
    try {
      const value = await request({ action: 'edit-end-date', confirmed: true, week: anchor.week, revision: anchor.revision,
        expectedEnd: anchor.endsAt, endsAt: end, releasePolicy: policy, releaseVerified: true })
      if (!value || typeof value !== 'object' || !('week' in value) || value.week !== anchor.week ||
          !('revision' in value) || value.revision !== anchor.revision || !('endsAt' in value) || value.endsAt !== end)
        throw new Error('End date response could not be verified.')
      if (current()) await completed(`Cup now ends ${date(end)} at 00:00 UTC. Future calendar shifted.`)
    } catch (error) {
      if (current()) await completed(`${error instanceof Error ? error.message : 'Could not change end date.'} Refresh and verify the calendar.`)
    } finally { busy = input.disabled = false; update() }
  }
  input.addEventListener('input', update)
  panel.append(label, preview, save)
  update()
  return panel
}
