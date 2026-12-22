// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { PushStatus } from '@/application/progression/pushNotificationPreferences'
import { createPushNotificationPanel } from '@/ui/components/pushNotificationPanel'

it('presents consent and toggles the installation notification preference only on taps', async () => {
  let status: PushStatus = 'off'
  const enable = vi.fn(async () => { status = 'on' })
  const disable = vi.fn(async () => { status = 'off' })
  const panel = createPushNotificationPanel({ status: async () => status, enable, disable, refresh: vi.fn() })
  const action = panel.root.querySelector<HTMLButtonElement>('[data-action="push-notifications-toggle"]')
  expect(action).not.toBeNull()
  await vi.waitFor(() => expect(action?.disabled).toBe(false))
  expect(enable).not.toHaveBeenCalled()
  action?.click()
  await vi.waitFor(() => expect(action?.textContent).toBe('Disable notifications'))
  expect(enable).toHaveBeenCalledOnce()
  action?.click()
  await vi.waitFor(() => expect(action?.textContent).toBe('Enable notifications'))
  expect(disable).toHaveBeenCalledOnce()
})

it('keeps permission denials visible and does not report enabled', async () => {
  const panel = createPushNotificationPanel({
    status: async () => 'off',
    enable: vi.fn().mockRejectedValue(new Error('Allow notifications in your browser settings.')),
    disable: vi.fn(), refresh: vi.fn(),
  })
  const action = panel.root.querySelector<HTMLButtonElement>('[data-action="push-notifications-toggle"]')
  await vi.waitFor(() => expect(action?.disabled).toBe(false))
  action?.click()
  await vi.waitFor(() => expect(panel.root.querySelector('[role="alert"]')?.textContent).toContain('Allow notifications'))
  expect(action?.textContent).toBe('Enable notifications')
})
