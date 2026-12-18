// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { attachIncidentTracking, createIncidentCheck } from '@/ui/admin/operations/incidentTracking'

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

it('refreshes attention after checking succeeds even if the incident panel is no longer current', async () => {
  let current = true
  let finish: (value: unknown) => void = () => undefined
  const request = vi.fn(() => new Promise<unknown>(resolve => { finish = resolve }))
  const onChecked = vi.fn()
  const row = createIncidentCheck('reference', request, () => current, onChecked, vi.fn())
  row.querySelector<HTMLButtonElement>('[data-action="admin-incident-check"]')?.click()
  expect(request).toHaveBeenCalledWith({ action: 'check', reference: 'reference' })
  current = false
  finish({ schemaVersion: 1, tracking: { checked: true } })
  await vi.waitFor(() => expect(onChecked).toHaveBeenCalledOnce())
})

it('refreshes attention when optional advanced tracking confirms a checked incident', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ schemaVersion: 1, tracking: { state: 'active', checked: false } })
    .mockResolvedValueOnce({ schemaVersion: 1, tracking: { state: 'resolved', recordedState: 'resolved', checked: true } })
  const onChecked = vi.fn()
  const details = document.createElement('details')
  attachIncidentTracking(details, 'reference', request, () => true, onChecked)
  details.querySelector<HTMLButtonElement>('[data-action="admin-tracking-load"]')?.click()
  await vi.waitFor(() => expect(details.textContent).toContain('Status: active'))
  expect(onChecked).not.toHaveBeenCalled()
  details.querySelector<HTMLButtonElement>('[data-action="admin-tracking-save"]')?.click()
  await vi.waitFor(() => expect(onChecked).toHaveBeenCalledOnce())
})
