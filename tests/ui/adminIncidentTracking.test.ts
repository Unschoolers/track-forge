// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { attachIncidentTracking } from '@/ui/admin/operations/incidentTracking'

it('shows recurrence and saves a fix reference with the loaded revision', async () => {
  const request = vi.fn().mockResolvedValue({ schemaVersion: 1, tracking: {
    state: 'reopened', recordedState: 'monitoring', revision: 'revision', pr: 977,
    deployedAt: '2026-12-15T21:00:00Z', note: 'Smoke tested',
  } })
  const details = document.createElement('details')
  attachIncidentTracking(details, 'reference', request, () => true)
  details.querySelector<HTMLButtonElement>('[data-action="admin-tracking-load"]')?.click()
  await vi.waitFor(() => expect(details.textContent).toContain('Possible regression'))
  details.querySelector<HTMLButtonElement>('[data-action="admin-tracking-save"]')?.click()
  await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    action: 'save', reference: 'reference', revision: 'revision', state: 'monitoring', pr: 977,
  })))
})
