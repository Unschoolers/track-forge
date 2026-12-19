import { expect, it, vi } from 'vitest'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { guestStartAction } from '@/ui/guestAccountActions'

it('retries inventory initialization without creating another guest', async () => {
  const account = { userId: 'guest', accountKind: 'guest', progress: null }
  const startGuest = vi.fn()
  const initialize = vi.fn(async () => account)
  const client = { snapshot: () => account, startGuest, initialize } as unknown as CloudProgressPort
  await guestStartAction(client)?.()
  expect(startGuest).not.toHaveBeenCalled()
  expect(initialize).toHaveBeenCalledOnce()
})
