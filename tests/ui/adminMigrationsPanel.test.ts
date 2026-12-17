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
  control('migration-dry-run').click()
  await vi.waitFor(() => expect(control('migration-apply').disabled).toBe(false))
  control('migration-apply').click()
  expect(send).toHaveBeenCalledTimes(2)
  expect(control('migration-apply').textContent).toBe('Confirm apply')
  control('migration-apply').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('1 operations applied'))
  expect(send).toHaveBeenNthCalledWith(3, 'migrations/test-migration', { mode: 'apply', digest })
  expect(send).toHaveBeenNthCalledWith(4, 'migrations/test-migration', { mode: 'dry-run' })
  expect(control('migration-apply').disabled).toBe(true)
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
  await vi.waitFor(() => expect(panel.querySelector('pre')?.textContent).toBe(JSON.stringify(diagnostics, null, 2)))
  expect(panel.querySelector<HTMLButtonElement>('[data-action="migration-apply"]')?.disabled).toBe(true)
  expect(panel.querySelector('[data-action="migration-copy-diagnostics"]')).not.toBeNull()
})
