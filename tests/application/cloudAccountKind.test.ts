import { expect, it } from 'vitest'
import { buildCloudAccount, decodeAccountResponse } from '@/application/progression/cloudProgressWire'

const guest = `guest_${'a'.repeat(32)}`
async function account(userId: string, accountKind?: unknown, expected?: string) {
  const response = Response.json({ userId, ...(accountKind === undefined ? {} : { accountKind }), progress: null, authOnly: true })
  return buildCloudAccount('session', false, await decodeAccountResponse(response, 'session', () => expected))
}

it('preserves server account kind across guest and upgraded identities', async () => {
  await expect(account(guest, 'guest')).resolves.toMatchObject({ userId: guest, accountKind: 'guest' })
  await expect(account(guest, 'registered')).resolves.toMatchObject({ userId: guest, accountKind: 'registered' })
  await expect(account('123')).resolves.toMatchObject({ userId: '123', accountKind: 'registered' })
})

it('rejects malformed or ambiguous identities and changes of owner', async () => {
  await expect(account(guest)).rejects.toThrow('Invalid cloud account identity')
  await expect(account(guest, 'unknown')).rejects.toThrow('Invalid cloud account identity')
  await expect(account('not-a-player', 'registered')).rejects.toThrow('Invalid cloud account identity')
  await expect(account('123', 'guest')).rejects.toThrow('Invalid cloud account identity')
  await expect(account(guest, 'registered', '123')).rejects.toThrow('Cloud account changed')
})
