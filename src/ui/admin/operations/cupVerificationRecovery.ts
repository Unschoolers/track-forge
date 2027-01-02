import { adminDialogs, reviewButton } from '../adminDialog'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { adminStatus } from '../adminComponents'
import { playerRecord, validCount } from '../playerData'
import type { DetailRequest } from './incidentDetail'

const LABELS = {
  issued: 'Race authorized', expired: 'Authorization expired', processing: 'Verification in progress',
  pending: 'Accepted · ready to retry', cooldown: 'Retry cooldown', verified: 'Server verified',
  rejected: 'Proof rejected', retired: 'Retired · new practice required', 'version-mismatch': 'Verifier version mismatch',
} as const
type Status = keyof typeof LABELS
type Job = ReturnType<typeof decodeJob>

function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
function timestamp(value: unknown): number | null {
  if (value === null) return null
  if (!validCount(value) || !Number.isFinite(new Date(value).getTime())) throw new Error('Invalid verification timestamp.')
  return value
}
function decodeJob(value: unknown) {
  const row = playerRecord(value)
  if (!row || !digest(row.draftId) || !digest(row.physicsVersion) ||
      typeof row.sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(row.sessionId) ||
      typeof row.status !== 'string' || !Object.hasOwn(LABELS, row.status) ||
      !validCount(row.round) || row.round < 1 || row.round > 12)
    throw new Error('Invalid practice recovery job.')
  const status = row.status as Status
  if (row.canRetry !== (status === 'pending') || row.canRetire !== (status === 'version-mismatch'))
    throw new Error('Invalid practice recovery capabilities.')
  return { draftId: row.draftId, sessionId: row.sessionId, physicsVersion: row.physicsVersion, status, round: row.round,
    receivedAt: timestamp(row.receivedAt), leaseUntil: timestamp(row.leaseUntil), retryAt: timestamp(row.retryAt),
    retiredAt: timestamp(row.retiredAt), verificationMs: timestamp(row.verificationMs) }
}
function decode(value: unknown) {
  const row = playerRecord(value)
  if (row?.schemaVersion !== 1 || !digest(row.physicsVersion)) throw new Error('Invalid practice recovery status.')
  return { physicsVersion: row.physicsVersion, job: row.job === null ? null : decodeJob(row.job) }
}
function dateLabel(value: number | null): string {
  return value === null ? '—' : new Date(value).toLocaleString()
}
function renderJobDetails(job: Job) {
  const detail = element('div', 'admin-service-operation')
  const attention = job.status === 'version-mismatch' || job.status === 'rejected' || job.status === 'cooldown'
  detail.append(element('strong', '', `Private Cup · Round ${job.round}`),
    adminStatus(LABELS[job.status], attention ? 'attention' : 'neutral'),
    element('p', 'admin-muted', `Draft ${job.draftId.slice(0, 12)} · Physics ${job.physicsVersion.slice(0, 12)}`),
    element('p', '', `Proof received: ${dateLabel(job.receivedAt)}`))
  if (job.leaseUntil !== null) detail.append(element('p', 'admin-muted', `Lease ends: ${dateLabel(job.leaseUntil)}`))
  if (job.retryAt !== null) detail.append(element('p', 'admin-muted', `Retry after: ${dateLabel(job.retryAt)}`))
  if (job.verificationMs !== null) detail.append(element('p', 'admin-muted', `Verifier response: ${job.verificationMs} ms`))
  if (job.retiredAt !== null) detail.append(element('p', 'admin-muted', `Retired: ${dateLabel(job.retiredAt)}`))
  return detail
}

export function createCupVerificationRecovery(request: DetailRequest, isCurrent: () => boolean, draftId?: string) {
  const panel = createUiSurface('section', 'admin-case admin-operations-health', 'dense')
  const status = statusText('admin-muted', 'Checking private practice verification…')
  const content = element('div', 'admin-operations-service')
  const refresh = button('Refresh', 'admin-cup-verification-refresh', () => { void load({ action: 'read' }) }, 'tf-menu-action')
  const actions = element('div', 'admin-actions')
  actions.append(refresh)
  panel.append(element('h2', '', 'Cup verification recovery'),
    element('p', 'admin-muted', 'Private practice only · one durable owner slot. No competitive results or rewards.'), status, content, actions)
  function render(data: ReturnType<typeof decode>) {
    const job = data.job
    content.replaceChildren(element('p', 'admin-muted', `Current physics ${data.physicsVersion.slice(0, 12)}`))
    if (!job) { content.append(element('p', '', 'No private practice verification job.')); return }
    if (draftId !== undefined && job.draftId !== draftId) {
      content.append(element('p', '', 'Another draft owns the verification slot. Recover that draft first in Incidents & Health.'))
      return
    }
    content.append(renderJobDetails(job))
    if (job.status === 'pending' || job.status === 'cooldown' || job.status === 'processing')
      content.append(element('p', '', 'Proof saved. No new race is needed; refresh or retry verification when ready.'))
    const reference = { draftId: job.draftId, sessionId: job.sessionId }
    if (job.status === 'pending') content.append(button('Retry verification', 'admin-cup-verification-retry',
      () => { void load({ action: 'retry', ...reference }) }, 'tf-menu-action tf-menu-action--primary'))
    if (job.status === 'version-mismatch') {
      content.append(element('p', '', 'The original verifier build is required to recover this proof. Restore that build or retire this private run and certify again.'),
        reviewButton('Retire obsolete private run', 'admin-cup-verification-retire', async () => {
          if (await adminDialogs.confirm('Retire this obsolete private proof? It cannot certify the round. You will need to race again.', 'Retire proof'))
            void load({ action: 'retire', ...reference })
        }, 'tf-menu-action button-danger'))
    }
  }
  async function load(body: Record<string, unknown>) {
    if (!isCurrent() || refresh.disabled) return
    refresh.disabled = true
    content.querySelectorAll('button').forEach(control => { control.disabled = true })
    status.textContent = body.action === 'read' ? 'Checking verification status…' : 'Processing recovery…'
    try {
      const result = decode(await request(body))
      if (!isCurrent()) return
      render(result)
      status.textContent = 'Current durable verification status.'
    } catch (error) {
      if (isCurrent()) {
        status.textContent = error instanceof Error ? error.message : 'Verification recovery unavailable. Refresh to retry.'
        if (body.action !== 'read') await refreshAfterFailure()
      }
    } finally { refresh.disabled = false }
  }
  async function refreshAfterFailure(): Promise<void> {
    try {
      const result = decode(await request({ action: 'read' }))
      if (isCurrent()) render(result)
    } catch { if (isCurrent()) status.textContent += ' Status could not be refreshed; use Refresh.' }
  }
  if (isCurrent()) void load({ action: 'read' })
  return panel
}
