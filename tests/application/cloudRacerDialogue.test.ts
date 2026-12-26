import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import type { DialogueMemory } from '@/domain/dialogue/memory'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { newQuestLedger } from '@/domain/progression/quests'

const memory: DialogueMemory = {
	id: '12345678-1234-4123-8123-123456789abc',
	at: 10,
	story: 'late-apex',
	tone: 'optimistic',
	voice: 'cool',
}

function setup(accountKind: 'registered' | 'guest' = 'registered') {
	const transport = vi.fn<typeof fetch>(async () =>
		Response.json({
			userId: accountKind === 'guest' ? `guest_${'a'.repeat(32)}` : '1002',
			accountKind,
			progress: null,
		}),
	)
	const identity = {
		requestCredential: async () => 'test-token',
		clearCredentialState: async () => undefined,
	}
	const client = new CloudProgressClient(
		'https://game.example/api',
		identity,
		transport,
	)
	return { client, transport }
}

it('uses authenticated GET for an empty sync and POST for uploaded entries', async () => {
	const { client, transport } = setup()
	await client.signIn()
	transport.mockResolvedValueOnce(Response.json({ entries: [] }))
	await expect(client.syncRacerDialogue('blue-racer', [])).resolves.toEqual([])
	expect(transport).toHaveBeenLastCalledWith(
		'https://game.example/api/trackforge/racer-dialogue-memory/blue-racer',
		expect.objectContaining({
			method: 'GET',
			credentials: 'omit',
			headers: { Authorization: 'Bearer test-token', 'X-TrackForge-Shop': '2' },
		}),
	)

	transport.mockResolvedValueOnce(Response.json({ entries: [memory] }))
	await expect(
		client.syncRacerDialogue('blue-racer', [memory]),
	).resolves.toEqual([memory])
	expect(transport).toHaveBeenLastCalledWith(
		'https://game.example/api/trackforge/racer-dialogue-memory/blue-racer',
		expect.objectContaining({
			method: 'POST',
			body: JSON.stringify({ entries: [memory] }),
			credentials: 'omit',
			headers: {
				'Content-Type': 'application/json',
				Authorization: 'Bearer test-token',
				'X-TrackForge-Shop': '2',
			},
		}),
	)
})

it('rejects guests and malformed IDs or responses without making unsafe writes', async () => {
	const { client, transport } = setup('guest')
	await client.signIn()
	const requestCount = transport.mock.calls.length
	await expect(
		client.syncRacerDialogue('blue-racer', [memory]),
	).rejects.toThrow('unavailable')
	expect(transport).toHaveBeenCalledTimes(requestCount)

	const registered = setup()
	await registered.client.signIn()
	await expect(
		registered.client.syncRacerDialogue('../other', []),
	).rejects.toThrow('unavailable')
	registered.transport.mockResolvedValueOnce(
		Response.json({ entries: [{ ...memory, tone: 'loud' }] }),
	)
	await expect(
		registered.client.syncRacerDialogue('blue-racer', []),
	).rejects.toThrow('Invalid dialogue history')
})

it('rejects a late response after sign-out changes the account epoch', async () => {
	const { client, transport } = setup()
	await client.signIn()
	let complete!: (response: Response) => void
	transport.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				complete = resolve
			}),
	)
	const pending = client.syncRacerDialogue('blue-racer', [])
	await client.signOut()
	complete(Response.json({ entries: [memory] }))
	await expect(pending).rejects.toThrow('Account changed')
})

it('does not sync dialogue during a rehearsal', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(FORGE_PASS.startsAt - 1000)
  const rehearsal = { runId: '12345678-1234-4123-8123-123456789abc', seasonId: FORGE_PASS.id,
    expiresAt: FORGE_PASS.startsAt }
  const transport = vi.fn<typeof fetch>(async url => {
    const scoped = new URL(String(url)).pathname.endsWith('/rehearsal/start')
    return Response.json({ userId: '1002', accountKind: 'registered', ownerPremium: true, rehearsalAvailable: true,
      ...(scoped ? { rehearsal } : {}), progress: { ledger: newQuestLedger(FORGE_PASS.startsAt), ownedOutfits: [],
        revision: 1, legacyImported: false,
        forgePassV2: { seasonId: FORGE_PASS.id, days: [], spins: [],
          ...(scoped ? { rehearsal: { dailyDays: [], adminLevels: 0 } } : {}) } } })
  })
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'test-token', clearCredentialState: async () => undefined,
  }, transport)
  try {
    await client.signIn()
    await client.startSeasonRehearsal()
    const requestCount = transport.mock.calls.length
    await expect(client.syncRacerDialogue('blue-racer', [memory])).rejects.toThrow('unavailable')
    expect(transport).toHaveBeenCalledTimes(requestCount)
  } finally {
    await client.signOut()
    vi.useRealTimers()
  }
})
