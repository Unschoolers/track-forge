import { button, createUiSurface, element } from '@/ui/dom'

type Counts = Record<string, number>
type Batch = { operations: number; counts: Counts; diagnostics?: Record<string, unknown> }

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

/** Per-request cursor snapshots: a post-apply replan replaces its original
 * counts rather than counting the same batch twice. Cursors stay private. */
export function createMigrationScanSummary() {
  const root = createUiSurface('section', 'admin-migration-summary', 'dense')
  const batches = new Map<string | undefined, Batch>()
  const changes = new Map<string, number>()
  let applied = 0
  let complete = false
  function snapshot() {
    const remaining = new Map<string, number>()
    const blockers: Record<string, unknown>[] = []
    let remainingOperations = 0
    for (const batch of batches.values()) {
      remainingOperations += batch.operations
      addCounts(remaining, batch.counts)
      if (batch.diagnostics) blockers.push(batch.diagnostics)
    }
    return { complete, batches: batches.size, applied, remainingOperations,
      remaining: Object.fromEntries(remaining), changes: Object.fromEntries(changes), blockers }
  }
  function render() {
    const result = snapshot()
    root.hidden = !result.complete && !result.batches && !result.applied
    const counts = element('dl', 'admin-migration-counts')
    showMigrationCounts(counts, result.remaining)
    const totals = element('dl', 'admin-migration-counts')
    showMigrationCounts(totals, { batches: result.batches, remainingOperations: result.remainingOperations, applied: result.applied })
    root.replaceChildren(element('h3', undefined, result.complete ? 'Completed scan — totals' : 'Scan totals so far'),
      element('p', 'admin-muted', result.complete ? 'All batches inspected. Totals reflect the last observed state of each batch.' : 'Partial results — continue scanning to confirm totals.'),
      totals, element('h4', undefined, 'Remaining counts'), counts, migrationJsonCopy('Copy scan summary JSON', 'migration-copy-summary', JSON.stringify(result, null, 2)))
    if (result.applied) {
      const changes = element('dl', 'admin-migration-counts')
      showMigrationCounts(changes, result.changes)
      root.append(element('h4', undefined, 'Applied changes'), changes)
    }
    if (result.complete && result.blockers.length) root.append(element('pre', 'admin-migration-json', JSON.stringify({ blockers: result.blockers }, null, 2)))
  }
  render()
  return {
    root,
    reset() { batches.clear(); changes.clear(); applied = 0; complete = false; render() },
    incomplete() { complete = false; render() },
    record(after: string | undefined, plan: Batch | undefined) {
      complete = plan === undefined
      if (plan) batches.set(after, plan)
      else batches.delete(after)
      render()
    },
    applied(count: number, counts: Counts) { applied += count; addCounts(changes, counts); complete = false; render() },
  }
}
