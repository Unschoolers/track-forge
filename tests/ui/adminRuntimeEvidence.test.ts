// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createRuntimeEvidence } from '@/ui/admin/operations/runtimeEvidence'

it('loads runtime observations on demand and shows captured stack evidence', async () => {
  const request = vi.fn().mockResolvedValue({ schemaVersion: 1, status: 'available', evidence: { truncated: false, rows: [
    { time: '2026-12-15T20:00:00Z', category: 'timer', samples: 1, operation: 'trackForgeAutomaticCupSchedule',
      exception: { errorType: 'TypeError', message: 'page.resources is not iterable', stack: ['apps/api/src/cups/automaticCupScheduleTimer.js:12:3'] } },
    { time: '2026-12-15T20:01:00Z', category: 'platform', samples: 1, hostType: 'System.InvalidOperationException' },
  ] } })
  const panel = createRuntimeEvidence(request, () => true)
  expect(request).not.toHaveBeenCalled()
  panel.querySelector<HTMLButtonElement>('[data-action="admin-runtime-load"]')?.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Background job exception'))
  expect(panel.textContent).toContain('automaticCupScheduleTimer.js:12:3')
  expect(panel.textContent).toContain('System.InvalidOperationException')
  expect(panel.textContent).toContain('Copy runtime report')
})

it('explains the known monitoring failure instead of displaying an empty diagnostic result', async () => {
  const panel = createRuntimeEvidence(vi.fn().mockResolvedValue({ schemaVersion: 1, status: 'unavailable', reason: 'monitoring-not-configured' }), () => true)
  panel.querySelector<HTMLButtonElement>('[data-action="admin-runtime-load"]')?.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Runtime monitoring is not configured.'))
  expect(panel.querySelector('[data-action="admin-runtime-copy"]')).toBeNull()
})
