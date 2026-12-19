import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { AccountWelcomeOptions } from '@/ui/modals/accountWelcomeModal'

export function guestStartAction(client: CloudProgressPort): (() => Promise<void>) | undefined {
  if (!client.startGuest) return undefined
  return async () => {
    const current = client.snapshot()
    const account = current?.accountKind === 'guest' ? current : await client.startGuest?.()
    if (account && !account.authOnly && !account.progress) {
      const ready = await client.initialize()
      if (ready.userId !== account.userId) throw new Error('Account changed.')
    }
  }
}

export function accountWelcomeOptions(client: CloudProgressPort, careerAccountReady?: () => void): AccountWelcomeOptions {
  const startGuest = guestStartAction(client)
  const forgetGuest = client.forgetGuest?.bind(client)
  return { ...(startGuest ? { startGuest, ...(forgetGuest ? { forgetGuest } : {}) } : {}),
    ...(careerAccountReady ? { careerAccountReady } : {}) }
}
