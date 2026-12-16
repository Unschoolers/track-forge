import { button, element } from '@/ui/dom'
import { playerRecord } from '../playerData'
import type { DetailRequest } from './incidentDetail'

const STATES = ['investigating', 'monitoring', 'resolved']
function decode(value: unknown) {
  const data = playerRecord(value)
  const row = playerRecord(data?.tracking)
  if (data?.schemaVersion !== 1 || !row || !['active', 'reopened', ...STATES].some(state => state === row.state)) throw new Error('Invalid tracking.')
  return row
}

export function attachIncidentTracking(details: HTMLDetailsElement, reference: string, request: DetailRequest, current: () => boolean) {
  const root = element('div', 'admin-incident-tracking')
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  const controls = element('div', 'admin-actions')
  const select = element('select', 'admin-announcement-input')
  select.setAttribute('aria-label', 'Incident status')
  for (const state of STATES) {
    const option = element('option', '', state)
    option.value = state
    select.append(option)
  }
  const pr = element('input', 'admin-announcement-input')
  pr.type = 'number'
  pr.min = '1'
  pr.placeholder = 'GitHub PR number'
  pr.setAttribute('aria-label', 'GitHub PR number')
  const deployment = element('input', 'admin-announcement-input')
  deployment.type = 'datetime-local'
  deployment.setAttribute('aria-label', 'Deployment time (local)')
  const note = element('textarea', 'admin-announcement-input')
  note.maxLength = 500
  note.placeholder = 'Resolution notes (no player data)'
  note.setAttribute('aria-label', 'Resolution notes')
  let revision: string | undefined
  let pending = false
  let loaded = false
  const reload = button('Load incident tracking', 'admin-tracking-load', () => { void read() }, 'tf-menu-action')
  const save = button('Save tracking', 'admin-tracking-save', () => { void write() }, 'tf-menu-action')
  save.disabled = true
  controls.append(reload, save)
  root.append(element('h4', '', 'Incident tracking'), status, select, pr, deployment, note, controls)
  details.append(root)
  details.addEventListener('toggle', () => { if (details.open && !loaded) void read() })
  function apply(value: unknown) {
    const row = decode(value)
    revision = typeof row.revision === 'string' ? row.revision : undefined
    select.value = STATES.find(state => state === row.recordedState) ?? 'investigating'
    pr.value = typeof row.pr === 'number' ? String(row.pr) : ''
    const date = typeof row.deployedAt === 'string' ? new Date(row.deployedAt) : undefined
    deployment.value = date && Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
    note.value = typeof row.note === 'string' ? row.note : ''
    status.textContent = row.state === 'reopened'
      ? 'Possible regression: a matching failure was observed after the recorded deployment time.'
      : `Status: ${String(row.state)}. Deployment and resolution are operator-attested.`
    loaded = true
  }
  async function read() {
    if (pending || !current()) return
    pending = true
    save.disabled = true
    try { const result = await request({ action: 'read', reference }); if (current()) apply(result) }
    catch { if (current()) status.textContent = 'Tracking unavailable. Reload to retry.' }
    finally { pending = false; save.disabled = !loaded }
  }
  async function write() {
    if (pending || !loaded || !current()) return
    pending = true
    save.disabled = true
    try {
      const result = await request({ action: 'save', reference, revision, state: select.value, note: note.value,
        ...(pr.value ? { pr: Number(pr.value) } : {}),
        ...(deployment.value ? { deployedAt: new Date(deployment.value).toISOString() } : {}) })
      if (current()) apply(result)
    } catch { if (current()) status.textContent = 'Tracking not saved. Reload before retrying.' }
    finally { pending = false; save.disabled = !loaded }
  }
}
