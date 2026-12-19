// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createSecureAccountModal } from '@/ui/modals/secureAccountModal'
import { createAccountAvatarControl } from '@/ui/components/accountAvatarControl'
import { requireFixture } from '../fixtures/requireFixture'

it('explains guest data risk and offers a working dismissal in a glass dialog', () => {
  const close = vi.fn()
  const modal = createSecureAccountModal(vi.fn(async () => undefined), close)
  expect(modal.dataset.uiMaterial).toBe('glass')
  expect(modal.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Secure your account')
  expect(modal.textContent).toContain("Don't lose your data!")
  expect(modal.textContent).toContain('30 days of inactivity')
  expect(modal.textContent).toContain('lose this device')
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-dismiss"]')).click()
  expect(close).toHaveBeenCalledOnce()
})

it('shows link errors and lets the player retry', async () => {
  const link = vi.fn().mockRejectedValueOnce(new Error('Connection cancelled.')).mockResolvedValueOnce(undefined)
  const modal = createSecureAccountModal(link, vi.fn())
  const connect = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]'))
  document.body.append(modal)
  connect.click()
  expect([...modal.querySelectorAll('button')].every(button => button.disabled)).toBe(true)
  await vi.waitFor(() => expect(modal.querySelector('[role="status"]')?.textContent).toBe('Connection cancelled.'))
  expect([...modal.querySelectorAll('button')].every(button => !button.disabled)).toBe(true)
  expect(document.activeElement).toBe(connect)
  connect.click()
  await vi.waitFor(() => expect(link).toHaveBeenCalledTimes(2))
  modal.remove()
})

it('uses the guest name initial and routes avatar selection to account security', () => {
  const selectAvatar = vi.fn()
  const secureAccount = vi.fn()
  const control = createAccountAvatarControl({ kind: 'guest', name: '  Luna', avatar: { starterId: 'starter:street-racer', rarity: 'Common' }, selectAvatar, secureAccount })
  expect(control.querySelector('.racer-portrait')?.textContent).toBe('L')
  expect(control.querySelector('img')).toBeNull()
  control.click()
  expect(secureAccount).toHaveBeenCalledOnce()
  expect(selectAvatar).not.toHaveBeenCalled()
})

it.each(['registered', 'offline'] as const)('routes %s avatar selection to the picker', kind => {
  const selectAvatar = vi.fn()
  const secureAccount = vi.fn()
  const control = createAccountAvatarControl({ kind, name: 'Luna', selectAvatar, secureAccount })
  control.click()
  expect(selectAvatar).toHaveBeenCalledOnce()
  expect(secureAccount).not.toHaveBeenCalled()
})

it('offers an explicit switch after a link conflict and keeps the guest on dismissal', async () => {
  const { GuestLinkConflict } = await import('@/application/progression/deviceSession')
  const link = vi.fn(async () => { throw new GuestLinkConflict() })
  const close = vi.fn()
  const switchAccount = vi.fn(async () => undefined)
  const modal = createSecureAccountModal(link, close, switchAccount)
  document.body.append(modal)
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')).click()
  await vi.waitFor(() => expect(modal.textContent).toContain('Progress is not merged'))
  const choice = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-switch"]'))
  expect(choice.hidden).toBe(false)
  expect(switchAccount).not.toHaveBeenCalled()
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-dismiss"]')).click()
  expect(close).toHaveBeenCalledOnce()
  expect(switchAccount).not.toHaveBeenCalled()
  modal.remove()
})

it('switches accounts only after the player selects the conflict choice', async () => {
  const { GuestLinkConflict } = await import('@/application/progression/deviceSession')
  const switchAccount = vi.fn(async () => undefined)
  const modal = createSecureAccountModal(async () => { throw new GuestLinkConflict() }, vi.fn(), switchAccount)
  document.body.append(modal)
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')).click()
  const choice = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-switch"]'))
  await vi.waitFor(() => expect(choice.hidden).toBe(false))
  choice.click()
  await vi.waitFor(() => expect(switchAccount).toHaveBeenCalledOnce())
  modal.remove()
})

it('offers explicit recovery after a link error without switching accounts', async () => {
  const recover = vi.fn(async () => undefined)
  const switchAccount = vi.fn(async () => undefined)
  const modal = createSecureAccountModal(async () => { throw new Error('Network error') }, vi.fn(), switchAccount, recover)
  document.body.append(modal)
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')).click()
  const choice = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="secure-account-recover"]'))
  await vi.waitFor(() => expect(choice.hidden).toBe(false))
  expect(recover).not.toHaveBeenCalled()
  choice.click()
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce())
  expect(switchAccount).not.toHaveBeenCalled()
  modal.remove()
})
