import { button, createUiSurface, element } from '@/ui/dom'

type Counts = Record<string, number>
type Batch = { operations: number; counts: Counts; outcome: string; diagnostics?: Record<string, unknown>; execution?: Record<string, unknown> }
type Step = { batch: number; mode: string; result: Record<string, unknown> }

function addCounts(totals: Map<string, number>, counts: Counts) {
  for (const [key, value] of Object.entries(counts)) totals.set(key, (totals.get(key) ?? 0) + value)
}

export function showMigrationCounts(output: HTMLElement, data: Counts) {
  output.replaceChildren()
  for (const [key, value] of Object.entries(data)) output.append(element('dt', undefined, key), element('dd', undefined, value.toLocaleString()))
}

export function migrationJsonCopy(label: string, action: string, json: string) {
  const copy = button(label, action, () => {
    void navigator.clipboard.writeText(json).then(() => { copy.textContent = 'Copied' }, () => { copy.textContent = 'Copy failed' })
  }, 'tf-menu-action')
  return copy
}

function appendStep(history: HTMLElement, step: Step, index: number) {
  const item = element('li', 'admin-migration-step')
  const details = element('details')
  const title = step.result.outcome ?? (step.result.done === true ? 'scan exhausted' : step.mode)
  const json = JSON.stringify(step, null, 2)
  details.append(element('summary', undefined, `Step ${index} · Batch ${step.batch} · ${String(title)}`),
    migrationJsonCopy('Copy step JSON', 'migration-copy-step', json), element('pre', 'admin-migration-json', json))
  item.append(details)
  history.append(item)
}

function aggregate(batches: ReadonlyMap<string | undefined, Batch>) {
  const remaining = new Map<string, number>()
  const outcomes = new Map<string, number>()
  const blockers: Record<string, unknown>[] = []
  let remainingOperations = 0
  for (const batch of batches.values()) {
    remainingOperations += batch.operations
    addCounts(remaining, batch.counts)
    addCounts(outcomes, { [batch.outcome]: 1 })
    if (batch.outcome === 'blocked' && batch.diagnostics) blockers.push(batch.diagnostics)
  }
  return { batches: batches.size, remainingOperations, remaining: Object.fromEntries(remaining), outcomes: Object.fromEntries(outcomes), blockers }
}

function renderTotals(root: HTMLElement, result: ReturnType<typeof aggregate> & { complete: boolean; applied: number; changes: Counts; steps: readonly Step[]; migration: string }) {
  root.hidden = !result.steps.length
  const counts = element('dl', 'admin-migration-counts')
  showMigrationCounts(counts, result.remaining)
  const totals = element('dl', 'admin-migration-counts')
  showMigrationCounts(totals, { batches: result.batches, remainingOperations: result.remainingOperations, applied: result.applied })
  const outcomes = element('dl', 'admin-migration-counts')
  showMigrationCounts(outcomes, result.outcomes)
  root.replaceChildren(element('h3', undefined, result.complete ? 'Completed scan — totals' : 'Scan totals so far'),
    element('p', 'admin-muted', result.complete ? 'All batches inspected. Totals reflect the last observed state of each batch.' : 'Partial results — continue scanning to confirm totals.'),
    totals, element('h4', undefined, 'Batch outcomes'), outcomes, element('h4', undefined, 'Remaining counts'), counts,
    migrationJsonCopy('Copy scan summary JSON', 'migration-copy-summary', JSON.stringify(result, null, 2)))
  if (result.applied) {
    const changes = element('dl', 'admin-migration-counts')
    showMigrationCounts(changes, result.changes)
    root.append(element('h4', undefined, 'Applied changes'), changes)
  }
  if (result.complete && result.blockers.length) root.append(element('pre', 'admin-migration-json', JSON.stringify({ blockers: result.blockers }, null, 2)))
}

/** Keep immutable step evidence and latest plan per input cursor separately.
 * Private cursors, plan digests and server payloads never enter the report. */
export function createMigrationScanSummary() {
  const root = createUiSurface('section', 'admin-migration-summary', 'dense')
  const totals = element('div')
  const history = element('ol', 'admin-migration-steps')
  root.append(totals, element('h3', undefined, 'Step history'), history)
  const batches = new Map<string | undefined, Batch>()
  const changes = new Map<string, number>()
  const steps: Step[] = []
  let migration = ''
  let applied = 0
  let complete = false
  function render() {
    root.hidden = !steps.length
    renderTotals(totals, { migration, complete, applied, ...aggregate(batches), changes: Object.fromEntries(changes), steps })
  }
  function recordStep(step: Step) {
    steps.push(step)
    appendStep(history, step, steps.length)
    render()
  }
  const batchNumber = (after: string | undefined) => batches.has(after) ? [...batches.keys()].indexOf(after) + 1 : batches.size + 1
  render()
  return {
    root,
    reset(id: string) { batches.clear(); changes.clear(); steps.length = 0; history.replaceChildren(); migration = id; applied = 0; complete = false; render() },
    incomplete() { complete = false; render() },
    record(after: string | undefined, plan: Batch | undefined, execution?: Record<string, unknown>) {
      const batch = batchNumber(after)
      complete = plan === undefined
      if (plan) batches.set(after, plan)
      else batches.delete(after)
      const result = plan ? { operations: plan.operations, outcome: plan.outcome, counts: plan.counts, diagnostics: plan.diagnostics, execution: plan.execution } : { done: true, execution }
      recordStep({ batch, mode: 'dry-run', result })
    },
    applied(after: string | undefined, result: { applied: number; changes: Counts; diagnostics?: Record<string, unknown>; execution?: Record<string, unknown> }) {
      applied += result.applied
      addCounts(changes, result.changes)
      complete = false
      recordStep({ batch: batchNumber(after), mode: 'apply', result })
    },
    failed(after: string | undefined, diagnostic: Record<string, unknown>) {
      complete = false
      recordStep({ batch: batchNumber(after), mode: 'failed', result: diagnostic })
    },
  }
}
