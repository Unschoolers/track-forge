import { decodeAdminEarlyAdvance } from '@/domain/race/cupLifecycle'
import { decodeCupPublicationPolicy } from '@/domain/race/cupPublicationPolicy'
import { confirmCupRelease } from './cupPublicationPreview'
import { button, createUiSurface, element } from '@/ui/dom'

export type CupAdvanceRequest = (body?: Record<string, unknown>) => Promise<unknown>
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function decodePreview(value: unknown, week: number) {
  if (!record(value) || typeof value.previousTitle !== 'string' || typeof value.nextTitle !== 'string' ||
      typeof value.ready !== 'boolean' || value.rewards !== 'normal-podium') throw new Error('Invalid advance preview.')
  const plan = decodeAdminEarlyAdvance(value.plan, week)
  const policy = value.releasePolicy === null ? null : decodeCupPublicationPolicy(value.releasePolicy)
  if (!plan || policy === undefined) throw new Error('Invalid advance preview.')
  return { plan, policy, ready: value.ready, previousTitle: value.previousTitle, nextTitle: value.nextTitle }
}
function utc(time: number) { return `${new Date(time).toISOString().slice(0, 16).replace('T', ' · ')} UTC` }

export function createCupAdvancePanel(request: CupAdvanceRequest, current: () => boolean, week: number, completed: (message: string) => Promise<void>) {
  const panel = createUiSurface('section', 'admin-cup-review', 'dense')
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  const details = element('div', 'admin-cup-review')
  const review = button('Review early Cup closure', 'admin-cup-advance-review', () => { void prepare() }, 'tf-menu-action button-danger')
  panel.append(element('h3', '', 'End Cup early & advance'), element('p', 'admin-muted',
    'Close the current competition, grant normal ranked rewards and bring the next published Cup forward.'), review, status, details)
  let busy = false
  async function prepare() {
    if (busy || !current()) return
    busy = review.disabled = true
    details.replaceChildren()
    status.textContent = 'Checking exact Cup selections…'
    try {
      const preview = decodePreview(await request(), week)
      if (!current() || !panel.isConnected) return
      show(preview)
    } catch (error) {
      if (current()) status.textContent = error instanceof Error ? error.message : 'Advance preview unavailable.'
    } finally { busy = review.disabled = false }
  }
  function show(preview: ReturnType<typeof decodePreview>) {
    const { plan, policy, ready, previousTitle, nextTitle } = preview
    status.textContent = policy ? (ready ? 'Ready for confirmation.' : 'Cup writes in progress or scheduled rollover is too close. Refresh later.') :
      'Release and enforce the compatible APK / EXE before advancing.'
    details.append(element('p', '', `End ${previousTitle} now · Start ${nextTitle} immediately`),
      element('p', 'admin-muted', plan.calendarShifted ? 'Next Cup lasts seven days from confirmation.' : `Next Cup retains its original end: ${utc(plan.next.endsAt)}`),
      element('p', '', plan.calendarShifted ? 'Existing results and normal rewards are preserved. All later Cups shift earlier. This cannot be undone.' : 'Existing results and normal rewards are preserved. Subsequent Cups are unchanged. This cannot be undone.'))
    if (!policy || !ready) return
    const commit = button('Confirm end & start next Cup', 'admin-cup-advance-confirm', () => { void apply() }, 'tf-menu-action button-danger')
    details.append(commit)
    async function apply() {
      if (busy || !current() || !policy || !confirmCupRelease(policy,
        `End ${previousTitle} now and start ${nextTitle}? Normal rewards settle after the existing five-minute grace. This cannot be undone.`)) return
      busy = review.disabled = commit.disabled = true
      status.textContent = 'Closing the current Cup…'
      try {
        const result = decodeAdminEarlyAdvance(await request({ action: 'advance', confirmed: true, week,
          previousRevision: plan.previous.revision, nextRevision: plan.next.revision, releasePolicy: policy, releaseVerified: true }), week)
        if (!result || result.previous.revision !== plan.previous.revision || result.next.revision !== plan.next.revision ||
            result.calendarShifted !== plan.calendarShifted || (!plan.calendarShifted && result.next.endsAt !== plan.next.endsAt)) throw new Error('Advance response could not be verified.')
        if (current()) await completed(`${nextTitle} is active. Previous Cup rewards settle after the grace period.`)
      } catch (error) {
        if (current()) await completed(`${error instanceof Error ? error.message : 'Cup advance unavailable.'} Calendar refreshed; verify the current Cup before trying again.`)
      } finally { busy = review.disabled = commit.disabled = false }
    }
  }
  return panel
}
