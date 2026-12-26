import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createMigrationsPanel } from '@/ui/admin/migrationsPanel'

it('requires a fresh dry run and explicit confirmation before applying a batch', async () => {
  const digest = 'a'.repeat(64)
  let applied = false
  const send = vi.fn(async (route: string, body?: Record<string, unknown>) => {
    if (route === 'migrations') return { available: ['test-migration'], completed: ['retired-migration'] }
    if (body?.mode === 'apply') {
      applied = true
      return { done: false, next: 'cursor', applied: 1, counts: { updated: 1 } }
    }
    return { done: false, next: 'cursor', digest, operations: applied ? 0 : 1, counts: { pending: applied ? 0 : 1 } }
  })
  const panel = createMigrationsPanel(send, () => true)
  const control = (id: string) => requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
  await vi.waitFor(() => expect(control('migration-dry-run').disabled).toBe(false))
  expect(control('migration-apply').disabled).toBe(true)
  expect(control('migration-apply').hidden).toBe(true)
  expect(control('migration-next').hidden).toBe(true)
  const archive = requireFixture(panel.querySelector<HTMLDetailsElement>('.admin-migration-archive'))
  expect(archive.open).toBe(false)
  expect(archive.querySelector('summary')?.textContent).toBe('Completed and retired (1)')
  control('migration-dry-run').click()
  await vi.waitFor(() => expect(control('migration-apply').disabled).toBe(false))
  expect(control('migration-apply').hidden).toBe(false)
  expect(control('migration-next').hidden).toBe(false)
  control('migration-apply').click()
  expect(send).toHaveBeenCalledTimes(2)
  expect(control('migration-apply').textContent).toBe('Confirm apply')
  control('migration-apply').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('1 operations applied'))
  expect(send).toHaveBeenNthCalledWith(3, 'migrations/test-migration', { mode: 'apply', digest })
  expect(send).toHaveBeenNthCalledWith(4, 'migrations/test-migration', { mode: 'dry-run' })
  expect(control('migration-apply').disabled).toBe(true)
  expect(control('migration-apply').hidden).toBe(true)
  expect(panel.textContent).toContain('retired-migration')
})

it('renders the complete blocker JSON without enabling apply', async () => {
  const diagnostics = { week: 20808, reason: 'calendarUnsafe', checks: { activationTooClose: true } }
  const send = vi.fn(async (route: string) => route === 'migrations'
    ? { available: ['future-cup-reset-v1'], completed: [] }
    : { done: false, next: 'cursor', digest: 'a'.repeat(64), operations: 0, counts: { blockedWeeks: 1 }, diagnostics })
  const panel = createMigrationsPanel(send, () => true)
  const dry = requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="migration-dry-run"]'))
  await vi.waitFor(() => expect(dry.disabled).toBe(false))
  dry.click()
  await vi.waitFor(() => expect(panel.querySelector('.admin-migration-diagnostics pre')?.textContent).toBe(JSON.stringify(diagnostics, null, 2)))
  expect(panel.querySelector<HTMLButtonElement>('[data-action="migration-apply"]')?.disabled).toBe(true)
  expect(panel.querySelector('[data-action="migration-copy-diagnostics"]')).not.toBeNull()
})

function summaryCount(panel: HTMLElement, key: string) {
  const labels = [...panel.querySelectorAll('.admin-migration-summary dt')]
  return labels.find(label => label.textContent === key)?.nextElementSibling?.textContent
}

function migrationControl(panel: HTMLElement, action: string) {
  return requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
}

it('retains cumulative dry-run totals and all blocker details at exhaustion, then resets on a fresh scan', async () => {
  const blocker = { week: 20815, reason: 'competitionActivity' }
  const send = vi.fn(async (route: string, body?: Record<string, unknown>) => {
    if (route === 'migrations') return { available: ['future-cup-reset-v1'], completed: [] }
    if (!body?.after) return { done: false, next: 'one', digest: 'a'.repeat(64), operations: 2, counts: { eligibleDocuments: 2, blockedWeeks: 0 } }
    if (body.after === 'one') return { done: false, next: 'two', digest: 'b'.repeat(64), operations: 0, counts: { eligibleDocuments: 0, blockedWeeks: 1 }, diagnostics: blocker }
    if (body.after === 'two') return { done: false, next: 'three', digest: 'c'.repeat(64), operations: 3, counts: { eligibleDocuments: 3, blockedWeeks: 0 } }
    return { done: true }
  })
  const panel = createMigrationsPanel(send, () => true)
  const dry = migrationControl(panel, 'migration-dry-run')
  const next = migrationControl(panel, 'migration-next')
  await vi.waitFor(() => expect(dry.disabled).toBe(false))
  dry.click()
  await vi.waitFor(() => expect(summaryCount(panel, 'eligibleDocuments')).toBe('2'))
  next.click()
  await vi.waitFor(() => expect(summaryCount(panel, 'blockedWeeks')).toBe('1'))
  next.click()
  await vi.waitFor(() => expect(summaryCount(panel, 'eligibleDocuments')).toBe('5'))
  next.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Completed scan — totals'))
  expect(summaryCount(panel, 'batches')).toBe('3')
  expect(panel.querySelectorAll('.admin-migration-steps li')).toHaveLength(4)
  expect(panel.querySelector('.admin-migration-steps')?.textContent).toContain('competitionActivity')
  expect(summaryCount(panel, 'remainingOperations')).toBe('5')
  expect(summaryCount(panel, 'blockedWeeks')).toBe('1')
  expect(JSON.parse(requireFixture(panel.querySelector('.admin-migration-summary pre')?.textContent))).toEqual({ blockers: [blocker] })
  expect(next.disabled).toBe(true)
  expect(migrationControl(panel, 'migration-apply').disabled).toBe(true)
  dry.click()
  await vi.waitFor(() => expect(summaryCount(panel, 'eligibleDocuments')).toBe('2'))
  expect(summaryCount(panel, 'blockedWeeks')).toBe('0')
  expect(panel.textContent).not.toContain('Completed scan — totals')
})

it('counts applied changes separately and replaces remaining counts when the same batch is replanned', async () => {
  let applied = false
  const send = vi.fn(async (route: string, body?: Record<string, unknown>) => {
    if (route === 'migrations') return { available: ['future-cup-reset-v1'], completed: [] }
    if (body?.mode === 'apply') {
      applied = true
      return { done: false, next: 'one', applied: 2, counts: { deletedDocuments: 2, rollbackReceipts: 1 } }
    }
    if (body?.after) return { done: true }
    return { done: false, next: 'one', digest: 'a'.repeat(64), operations: applied ? 0 : 2, counts: { eligibleDocuments: applied ? 0 : 2, blockedWeeks: 0 } }
  })
  const panel = createMigrationsPanel(send, () => true)
  const dry = migrationControl(panel, 'migration-dry-run')
  const apply = migrationControl(panel, 'migration-apply')
  await vi.waitFor(() => expect(dry.disabled).toBe(false))
  dry.click()
  await vi.waitFor(() => expect(apply.disabled).toBe(false))
  apply.click()
  apply.click()
  await vi.waitFor(() => expect(summaryCount(panel, 'eligibleDocuments')).toBe('0'))
  expect(summaryCount(panel, 'applied')).toBe('2')
  expect(summaryCount(panel, 'deletedDocuments')).toBe('2')
  migrationControl(panel, 'migration-next').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Completed scan — totals'))
  expect(summaryCount(panel, 'batches')).toBe('1')
  expect(summaryCount(panel, 'remainingOperations')).toBe('0')
  expect(summaryCount(panel, 'rollbackReceipts')).toBe('1')
  const steps = [...panel.querySelectorAll('.admin-migration-steps pre')].map(pre => JSON.parse(requireFixture(pre.textContent)))
  expect(steps).toMatchObject([{ mode: 'dry-run', result: { operations: 2 } }, { mode: 'apply', result: { applied: 2 } }, { mode: 'dry-run', result: { operations: 0 } }, { mode: 'dry-run', result: { done: true } }])
})
