import type { CloudProgressPort } from '@/application/progression/cloudProgress'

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
