// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { expect, it, vi } from 'vitest'
import { createCupVerificationRecovery } from '@/ui/admin/operations/cupVerificationRecovery'

const draftId = 'a'.repeat(64)
const sessionId = '11111111-1111-4111-8111-111111111111'
const version = 'b'.repeat(64)
const job = { draftId, sessionId, round: 2, physicsVersion: version, status: 'pending',
  receivedAt: 1000, retryAt: null, leaseUntil: null, retiredAt: null, verificationMs: null,
  canRetry: true, canRetire: false }
const reply = (value: unknown) => ({ schemaVersion: 1, physicsVersion: version, job: value })

it('retries the exact accepted proof and displays the durable result', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply(job)).mockResolvedValueOnce(reply({
    ...job, status: 'verified', canRetry: false, verificationMs: 143,
  }))
  const panel = createCupVerificationRecovery(request, () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Accepted · ready to retry'))
  panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-verification-retry"]')?.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Server verified'))
  expect(request).toHaveBeenLastCalledWith({ action: 'retry', draftId, sessionId })
  expect(panel.textContent).toContain('143 ms')
  expect(panel.querySelector('[data-action="admin-cup-verification-retry"]')).toBeNull()
})

it('requires explicit confirmation to retire an obsolete private proof', async () => {
  const obsolete = { ...job, status: 'version-mismatch', physicsVersion: 'c'.repeat(64), canRetry: false, canRetire: true }
  const request = vi.fn().mockResolvedValueOnce(reply(obsolete)).mockResolvedValueOnce(reply({
    ...obsolete, status: 'retired', canRetire: false, retiredAt: 2000,
  }))
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  try {
    const panel = createCupVerificationRecovery(request, () => true)
    await vi.waitFor(() => expect(panel.textContent).toContain('Verifier version mismatch'))
    const retire = panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-verification-retire"]')
    expect(retire).not.toBeNull()
    retire?.click()
    expect(request).toHaveBeenCalledOnce()
    retire?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('Retired · new practice required'))
    expect(request).toHaveBeenLastCalledWith({ action: 'retire', draftId, sessionId })
  } finally { confirmation.mockRestore() }
})

it('does not invent a healthy queue or render unsafe actions on malformed status', async () => {
  const panel = createCupVerificationRecovery(vi.fn().mockResolvedValue(reply({ ...job, status: 'verified' })), () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Invalid practice recovery capabilities'))
  expect(panel.querySelector('[data-action="admin-cup-verification-retry"]')).toBeNull()
})

it('does not offer another draft’s proof recovery actions', async () => {
  const request = vi.fn().mockResolvedValue(reply(job))
  const panel = createCupVerificationRecovery(request, () => true, 'd'.repeat(64))
  await vi.waitFor(() => expect(panel.textContent).toContain('Another draft owns the verification slot'))
  expect(panel.querySelector('[data-action="admin-cup-verification-retry"]')).toBeNull()
})

it('retains the accepted proof context after a failed retry and reloads cooldown', async () => {
  const request = vi.fn().mockResolvedValueOnce(reply(job)).mockRejectedValueOnce(new Error('Race verification temporarily unavailable.'))
    .mockResolvedValueOnce(reply({ ...job, status: 'cooldown', retryAt: 2000, canRetry: false }))
  const panel = createCupVerificationRecovery(request, () => true, draftId)
  await vi.waitFor(() => expect(panel.textContent).toContain('Accepted · ready to retry'))
  panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-verification-retry"]')?.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Retry cooldown'))
  expect(panel.textContent).toContain('Proof saved')
  expect(panel.textContent).toContain('Race verification temporarily unavailable.')
  expect(request).toHaveBeenLastCalledWith({ action: 'read' })
  expect(panel.querySelector('[data-action="admin-cup-verification-retry"]')).toBeNull()
})
