import { button, createUiSurface, element } from '@/ui/dom'
import { createMigrationScanSummary, migrationJsonCopy, showMigrationCounts } from './migrationScanSummary'

type Send = (route: string, body?: Record<string, unknown>) => Promise<unknown>
type Plan = { next: string; digest: string; operations: number; counts: Record<string, number>; outcome: string; diagnostics?: Record<string, unknown>; execution?: Record<string, unknown> }

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id))) throw new Error('Invalid migration catalog.')
  return value
}
function counts(value: unknown): Record<string, number> {
  if (!object(value)) throw new Error('Invalid migration counts.')
  const result: Record<string, number> = Object.create(null)
  for (const [key, count] of Object.entries(value)) {
    if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(key) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid migration count.')
    result[key] = count
  }
  return result
}
function decodePlan(value: unknown): Plan | undefined {
  if (!object(value)) throw new Error('Invalid migration response.')
  if (value.done === true) return undefined
  if (value.done !== false || typeof value.next !== 'string' || !value.next || value.next.length > 512 ||
      typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest) ||
      typeof value.operations !== 'number' || !Number.isSafeInteger(value.operations) || value.operations < 0) throw new Error('Invalid migration plan.')
  if (value.diagnostics !== undefined && !object(value.diagnostics)) throw new Error('Invalid migration diagnostics.')
  return { next: value.next, digest: value.digest, operations: value.operations, counts: counts(value.counts),
    outcome: decodeOutcome(value), ...optionalReport(value) }
}

function decodeOutcome(value: Record<string, unknown>): string {
  // Accept old API responses during independent backend/frontend deployment.
  if (value.outcome === undefined) return value.operations ? 'ready' : value.diagnostics ? 'blocked' : 'observed'
  if (typeof value.outcome !== 'string' || !['ready', 'blocked', 'skipped', 'no-change', 'observed'].includes(value.outcome) ||
      (value.outcome === 'ready') !== (Number(value.operations) > 0)) throw new Error('Invalid migration outcome.')
  return value.outcome
}

function optionalReport(value: Record<string, unknown>) {
  return { ...(object(value.diagnostics) ? { diagnostics: value.diagnostics } : {}),
    ...(object(value.execution) ? { execution: value.execution } : {}) }
}

function failureReport(error: unknown): Record<string, unknown> {
  if (object(error) && object(error.migrationReport)) return error.migrationReport
  return { reason: 'Request or response validation failed.' }
}

export function createMigrationsPanel(send: Send, isCurrent: () => boolean): HTMLElement {
  const view = migrationView()
  const summary = createMigrationScanSummary()
  const { root, select, setup, archive, output, status, description, controls, diagnostics } = view
  let after: string | undefined
  let plan: Plan | undefined
  let busy = false
  let confirmed = false
  function reset() { after = undefined; plan = undefined; confirmed = false; output.replaceChildren(); summary.reset(select.value); showDiagnostics(diagnostics); status.textContent = ''; update() }
  const dry = button('Dry run from start', 'migration-dry-run', () => { reset(); void run(loadPlan) }, 'tf-menu-action tf-menu-action--primary')
  const next = button('Next batch (read-only)', 'migration-next', () => {
    if (!plan || plan.next === after) return
    after = plan.next
    void run(loadPlan)
  }, 'tf-menu-action')
  const apply = button('Review apply', 'migration-apply', () => {
    if (!plan?.operations || busy) return
    if (!confirmed) {
      confirmed = true
      status.textContent = `Confirm production write: ${plan.operations} planned operations in this batch.`
      update()
      return
    }
    void commit()
  }, 'tf-menu-action tf-menu-action--primary')
  const cancel = button('Cancel apply', 'migration-cancel', () => { confirmed = false; status.textContent = 'No changes applied.'; update() }, 'tf-menu-action')
  select.addEventListener('change', reset)
  const update = () => updateControls({ select, dry, next, apply, cancel }, { busy, confirmed, plan, after })
  async function run(work: () => Promise<void>) {
    if (busy || !isCurrent()) return
    busy = true
    update()
    try { await work() }
    catch (error) {
      if (isCurrent()) {
        plan = undefined
        confirmed = false
        summary.failed(after, failureReport(error))
        status.textContent = error instanceof Error ? `${error.message} · Run a fresh dry run.` : 'Migration request failed. Run a fresh dry run.'
      }
    } finally { busy = false; if (isCurrent()) update() }
  }
  const request = (body: Record<string, unknown>) => send(`migrations/${encodeURIComponent(select.value)}`, { ...body, ...(after === undefined ? {} : { after }) })
  async function loadPlan() {
    plan = undefined
    confirmed = false
    status.textContent = 'Inspecting batch…'
    const raw = await request({ mode: 'dry-run' })
    if (!isCurrent()) return
    plan = decodePlan(raw)
    if (plan && plan.next === after) throw new Error('Migration cursor did not advance.')
    summary.record(after, plan, object(raw) && object(raw.execution) ? raw.execution : undefined)
    showMigrationCounts(output, plan?.counts ?? {})
    showDiagnostics(diagnostics, plan?.outcome === 'blocked' ? plan.diagnostics : undefined)
    status.textContent = plan ? `${plan.operations} planned operations in this batch. No writes performed.` : 'Scan exhausted. Run from start to verify remaining operations.'
  }
  async function commit() {
    const approved = plan
    if (!approved?.operations || !confirmed) return
    await run(async () => {
      plan = undefined
      confirmed = false
      const raw = await request({ mode: 'apply', digest: approved.digest })
      if (!isCurrent()) return
      const result = decodeApply(raw, approved)
      summary.applied(after, result)
      await loadPlan()
      if (isCurrent()) status.textContent = `${result.applied} operations applied. ${status.textContent}`
    })
  }
  controls.append(dry, next, apply, cancel)
  setup.append(element('h2', '', 'Review a migration'), select, controls, status)
  root.append(setup, description, summary.root, output, diagnostics, archive)
  update()
  void run(() => loadCatalog(send, isCurrent, view))
  return root
}

function decodeApply(raw: unknown, approved: Plan) {
  if (!object(raw) || raw.done !== false || raw.next !== approved.next || typeof raw.applied !== 'number' ||
      !Number.isSafeInteger(raw.applied) || raw.applied <= 0) throw new Error('Invalid apply response or no migration progress.')
  return { applied: raw.applied, changes: counts(raw.counts), ...optionalReport(raw) }
}

function migrationView() {
  const root = createUiSurface('section', 'admin-migrations', 'dense')
  const select = element('select')
  select.setAttribute('aria-label', 'Reviewed migration')
  const setup = createUiSurface('div', 'admin-migration-setup admin-case', 'dense')
  const archive = element('details', 'admin-migration-archive')
  archive.hidden = true
  const archiveLabel = element('summary')
  const history = element('ul', 'admin-migration-history')
  archive.append(archiveLabel, history)
  const output = element('dl', 'admin-migration-counts')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const description = element('p', 'admin-muted', 'Inspect a reviewed migration before applying a batch. A fresh dry run is required after every write.')
  const controls = element('div', 'admin-actions')
  const diagnostics = createUiSurface('section', 'admin-migration-diagnostics', 'dense')
  diagnostics.hidden = true
  return { root, select, setup, archive, archiveLabel, history, output, status, description, controls, diagnostics }
}

async function loadCatalog(send: Send, isCurrent: () => boolean, view: ReturnType<typeof migrationView>) {
  const data = await send('migrations')
  if (!isCurrent()) return
  if (!object(data)) throw new Error('Invalid migration catalog.')
  const { select, archive, archiveLabel, history, status } = view
  for (const id of ids(data.available)) {
    const option = element('option', undefined, id)
    option.value = id
    select.append(option)
  }
  const completed = ids(data.completed)
  for (const id of completed) history.append(element('li', undefined, id))
  archiveLabel.textContent = `Completed and retired (${completed.length})`
  archive.hidden = !completed.length
  status.textContent = select.value ? 'Select a migration and run a dry run.' : 'No migrations available.'
}

function showDiagnostics(output: HTMLElement, data?: Record<string, unknown>) {
  output.replaceChildren()
  output.hidden = !data
  if (!data) return
  const json = JSON.stringify(data, null, 2)
  const pre = element('pre', 'admin-migration-json', json)
  const copy = migrationJsonCopy('Copy blocker JSON', 'migration-copy-diagnostics', json)
  output.append(element('h3', undefined, 'Blocked batch details'), copy, pre)
}

function updateControls({ select, dry, next, apply, cancel }: {
  select: HTMLSelectElement; dry: HTMLButtonElement; next: HTMLButtonElement; apply: HTMLButtonElement; cancel: HTMLButtonElement
}, { busy, confirmed, plan, after }: { busy: boolean; confirmed: boolean; plan: Plan | undefined; after: string | undefined }) {
  select.disabled = busy
  dry.disabled = busy || !select.value
  next.hidden = !plan || plan.next === after || confirmed
  next.disabled = busy || next.hidden
  apply.hidden = !plan?.operations
  apply.disabled = busy || apply.hidden
  apply.textContent = confirmed ? 'Confirm apply' : 'Review apply'
  cancel.hidden = !confirmed
  cancel.disabled = busy
}
