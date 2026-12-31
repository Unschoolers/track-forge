import { FORGE_PASS } from '@/domain/progression/forgePass'
import { buildCloudAccount, decodeAccountResponse, decodeProgress } from '@/application/progression/cloudProgressWire'
import { INBOX_RETENTION_MS } from '@/domain/progression/inbox'
import { requireFixture } from '../fixtures/requireFixture'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import { CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE } from '@/domain/progression/trackChallenge'
import { challengeDeliveryMessage } from '@/application/progression/challengeDeliveryError'
import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { CUP_BOARDS, weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { newQuestLedger } from '@/domain/progression/quests'

const identity = () => ({
  requestCredential: vi.fn(async () => 'google-id-token'),
  clearCredentialState: vi.fn(async () => undefined),
})
const reply = (userId = '1001') => new Response(JSON.stringify({ userId, progress: null }), { status: 200 })

it('uses a dedicated bearer without sending ambient cookies, then imports the exact local ledger', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api/', identity(), transport)
  const ledger = newQuestLedger(0)
  await client.signIn()
  await client.initialize(ledger)
  expect(transport).toHaveBeenNthCalledWith(1, 'https://game.example/api/trackforge/inventory?backgrounds=1',
    expect.objectContaining({ method: 'GET', credentials: 'omit', headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer google-id-token' } }))
  expect(transport).toHaveBeenNthCalledWith(2, 'https://game.example/api/trackforge/initialize?backgrounds=1',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ legacy: ledger }) }))
})

it.each(['guest', 'registered'] as const)('uses the server owner and %s account kind independently of credential subject', async accountKind => {
  const owner = `guest_${'a'.repeat(32)}`
  const credential = `header.${btoa(JSON.stringify({ sub: 'another-provider-subject', exp: 4102444800 }))}.signature`
  const auth = { requestCredential: vi.fn(async () => credential), clearCredentialState: vi.fn(async () => undefined) }
  const remembered = rememberedAccount()
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: owner, accountKind, progress: null }))
  const client = new CloudProgressClient('https://game.example/api', auth, transport, { remembered })
  await expect(client.signIn()).resolves.toMatchObject({ userId: owner, accountKind })
  expect(remembered.read()).toBe(owner)
  expect(transport).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: { 'X-TrackForge-Shop': '2', Authorization: `Bearer ${credential}` } }))
})

it('does not silently fall back to local writes if the server fails', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 503 }))
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('503')
})

it('requests expanded Cup allowances through the authenticated attempt endpoint', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(Response.json({ protocol: 1, attempt: null }))
  await client.officialCupAttempt({ protocol: 1, action: 'read', week: WEEKLY_CUP_START, revision: 'a'.repeat(64) })
  expect(String(transport.mock.calls.at(-1)?.[0])).toContain('weekly-cup/attempt?contract=2&mixedContract=2')
})

it('requests a rank-only Cup response and decodes exact rank or unranked status', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ ranking: 'time-v1', rank: 7 })))
  await expect(client.cupRank('weekly-v2', 'normal', undefined, 20700)).resolves.toEqual({ ranking: 'time-v1', rank: 7 })
  expect(String(transport.mock.calls.at(-1)?.[0])).toContain('response=rank')
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ ranking: 'time-v1', rank: null })))
  await expect(client.cupRank('weekly-v2', 'normal', undefined, 20700)).resolves.toEqual({ ranking: 'time-v1', rank: null })
})

it('loads the fixed Cup leader through the authenticated board route without a week', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const board = 'classic-v2'
  const pose = { x: 0, y: 0, z: 0, angle: 0, structureRunId: null }
  const replay = { car: 'red', laps: 1, time: 10, conditions: { difficulty: 'normal', lighting: 'day', weather: 'clear' },
    frames: [{ ...pose, t: 0 }, { ...pose, t: 10 }] }
  const rounds = CUP_BOARDS[board].map(trackId => ({ trackId, revision: 0, replay }))
  const leader = { name: 'Racer', timeMs: 40_000, rounds }
  transport.mockResolvedValueOnce(Response.json({ leader }))
  await expect(client.fixedCupLeaderGhost(board)).resolves.toEqual(leader)
  const request = new URL(String(transport.mock.calls.at(-1)?.[0]))
  expect(request.pathname).toBe('/api/trackforge/cup-leaderboard')
  expect(Object.fromEntries(request.searchParams)).toEqual({ board, difficulty: 'normal', response: 'leader-ghost' })
  expect(transport.mock.calls.at(-1)?.[1]).toMatchObject({ method: 'GET', credentials: 'omit',
    headers: { Authorization: 'Bearer google-id-token' } })

  transport.mockResolvedValueOnce(Response.json({ leader: null }))
  await expect(client.fixedCupLeaderGhost(board)).resolves.toBeNull()

  transport.mockResolvedValueOnce(Response.json({ leader: { ...leader, timeMs: 1 } }))
  await expect(client.fixedCupLeaderGhost(board)).rejects.toThrow('The leaderboard ghost is invalid.')
})

it('sends the selected verified Cup rival and pinned projection using the existing authenticated endpoint', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const friendId = '11111111-1111-4111-8111-111111111111'
  const projection = 'a'.repeat(64)
  const response = { rival: 'friend', leader: null }
  transport.mockResolvedValueOnce(Response.json(response))
  await expect(client.verifiedCupLeaderRound(20700, 1, projection, undefined, { kind: 'friend', friendId })).resolves.toEqual(response)
  const request = new URL(String(transport.mock.calls.at(-1)?.[0]))
  expect(request.pathname).toBe('/api/trackforge/cup-leaderboard')
  expect(Object.fromEntries(request.searchParams)).toEqual({
    board: 'weekly-v2', difficulty: 'normal', week: '20700', response: 'verified-leader-ghost', round: '1',
    projection, rival: 'friend', friendId,
  })
})

it('adapts an older full-board Cup response for the rank hero', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ ranking: 'time-v1', entries: [],
    personalBest: { name: 'Me', car: 'blue', points: 30, timeMs: 80000, mine: true },
    personalRank: 12, totalPlayers: 40, neighbors: [] })))
  await expect(client.cupRank('weekly-v2', 'normal', undefined, 20700)).resolves.toEqual({ ranking: 'time-v1', rank: 12 })
})

it('requests mutation acknowledgements and accepts both acknowledgements and legacy boards', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const run = { board: 'curated-v1' as const, difficulty: 'normal' as const, car: 'blue' as const,
    rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 10000 })) }
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ accepted: true, action: 'publish' }), { status: 200 }))
  await expect(client.publishCupResult(run, 'Player')).resolves.toEqual({ accepted: true, action: 'publish' })
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/cup-leaderboard?board=curated-v1&difficulty=normal&response=ack',
    expect.objectContaining({ method: 'POST', body: expect.stringContaining('"action":"publish"') }))

  const row = { name: 'Player', car: 'blue', points: 30, timeMs: 30000, mine: true }
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ ranking: 'time-v1', entries: [row], personalBest: row }), { status: 200 }))
  await expect(client.publishCupResult(run, 'Player')).resolves.toMatchObject({ personalBest: row })

  transport.mockResolvedValueOnce(new Response(JSON.stringify({ accepted: true, action: 'claim-reward', weeklyReward: 'blue:podium-racer' }), { status: 200 }))
  await expect(client.claimWeeklyCupReward(Date.UTC(2026, 11, 7) / 86400000, 'normal')).resolves.toEqual({
    accepted: true, action: 'claim-reward', weeklyReward: 'blue:podium-racer',
  })
  expect(transport).toHaveBeenLastCalledWith(expect.stringContaining('response=ack'), expect.anything())
})

it('rejects stale responses after sign-out', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  let complete!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const pending = client.refresh()
  await client.signOut()
  complete(reply())
  await expect(pending).rejects.toThrow('Account changed')
  await expect(client.refresh()).rejects.toThrow('Sign in')
})

it('authentication-only mode verifies the account without allowing inventory writes', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ userId: '1002', progress: null, authOnly: true })))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: true })
  await expect(client.signIn()).resolves.toMatchObject({ userId: '1002', authOnly: true })
  expect(transport).toHaveBeenNthCalledWith(1, 'https://game.example/api/trackforge/session?backgrounds=1',
    expect.objectContaining({ method: 'GET', credentials: 'omit', headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer google-id-token' } }))
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('disabled')
  expect(transport).toHaveBeenCalledTimes(1)
})

it('rejects an old account response after switching accounts', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply('1003'))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  let complete!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const pending = client.refresh()
  transport.mockResolvedValueOnce(reply('1004'))
  await expect(client.signIn()).resolves.toMatchObject({ userId: '1004' })
  complete(reply('1003'))
  await expect(pending).rejects.toThrow('Account changed')
})

const progressReply = (revision: number, userId = '1001', ownedOutfits: string[] = []) => new Response(JSON.stringify({
  userId, progress: { ledger: newQuestLedger(0), revision, ownedOutfits, legacyImported: false },
}))

it('uses the current revision for cosmetic mutations and refreshes after conflict', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 409 }))
  await expect(client.paint('blue', 'factory')).rejects.toThrow('Refresh')
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/paint?backgrounds=1',
    expect.objectContaining({ body: JSON.stringify({ car: 'blue', choice: 'factory', expectedRevision: 1 }) }))
  transport.mockResolvedValueOnce(progressReply(2))
  await client.refresh()
  transport.mockResolvedValueOnce(progressReply(3))
  await client.equipOutfit('blue', 'blue:default')
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/outfit?backgrounds=1',
    expect.objectContaining({ body: JSON.stringify({ car: 'blue', outfitId: 'blue:default', expectedRevision: 2 }) }))
  expect(client.snapshot()?.progress?.revision).toBe(3)
})

const conversionReceipt = (sourceId: string, delta: Record<string, number>) => new Response(JSON.stringify({
  userId: '1001', progress: { ledger: newQuestLedger(0), revision: 2, ownedOutfits: [], legacyImported: false },
  transaction: { id: `paint:${sourceId}`, sourceId, kind: 'paint-transaction', type: 'paint-conversion', schemaVersion: 1,
    economyVersion: 1, sequence: 2, timestamp: 2, delta },
}))

it('binds a paint conversion acknowledgement to the confirmed price, source and revision', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(conversionReceipt('convert:blue:cyan:1', { cyan: -100, turquoise: 1 }))
  await expect(client.convertPaint('blue', 'cyan')).rejects.toThrow('does not match')
  expect(client.snapshot()?.progress?.revision).toBe(1)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/paint-convert?backgrounds=1',
    expect.objectContaining({ body: JSON.stringify({ car: 'blue', color: 'cyan', expectedRevision: 1, expectedCost: 10 }) }))
  transport.mockResolvedValueOnce(conversionReceipt('convert-v2:blue:cyan:2', { cyan: -10, turquoise: 1 }))
  await expect(client.convertPaint('blue', 'cyan')).rejects.toThrow('does not match')
  transport.mockResolvedValueOnce(conversionReceipt('convert-v2:blue:cyan:1', { cyan: -10, turquoise: 1 }))
  await expect(client.convertPaint('blue', 'cyan')).resolves.toMatchObject({ progress: { revision: 2 }, transaction: { delta: { cyan: -10, turquoise: 1 } } })
})

it('sends one batch exchange and accepts only the confirmed batch receipt', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(conversionReceipt('convert-v3:blue:cyan:1:2', { cyan: -20, turquoise: 2 }))
  await expect(client.convertPaint('blue', 'cyan', 6)).rejects.toThrow('does not match')
  expect(client.snapshot()?.progress?.revision).toBe(1)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/paint-convert?backgrounds=1',
    expect.objectContaining({ body: JSON.stringify({ car: 'blue', color: 'cyan', expectedRevision: 1, expectedCost: 60, batches: 6 }) }))
  transport.mockResolvedValueOnce(conversionReceipt('convert-v3:blue:cyan:1:6', { cyan: -60, turquoise: 6 }))
  await expect(client.convertPaint('blue', 'cyan', 6)).resolves.toMatchObject({
    progress: { revision: 2 }, transaction: { delta: { cyan: -60, turquoise: 6 } },
  })
})

it('rejects invalid conversion batch counts before sending a request', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockClear()
  for (const batches of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    await expect(client.convertPaint('blue', 'cyan', batches)).rejects.toThrow('Invalid paint conversion batch count')
  }
  expect(transport).not.toHaveBeenCalled()
})

it('rejects lower revisions and never replaces a newer account snapshot', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(4))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(progressReply(2))
  await expect(client.refresh()).rejects.toThrow('Stale')
  expect(client.snapshot()?.progress?.revision).toBe(4)
  await client.signOut()
  expect(client.snapshot()).toBeUndefined()
})

it('does not accept malformed entitlement data or leak the old account during a switch', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(progressReply(1, '1004', ['red:default']))
  await expect(client.signIn()).rejects.toThrow('Invalid cloud inventory')
  expect(client.snapshot()).toBeUndefined()
})

it('invokes browser fetch with the global receiver in the Android authentication preview', async () => {
  const transport: typeof fetch = function (this: unknown) {
    if (this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
    return Promise.resolve(new Response(JSON.stringify({ userId: '123', progress: null, authOnly: true })))
  }
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: true })
  await expect(client.signIn()).resolves.toEqual({ userId: '123', accountKind: 'registered', progress: null, authOnly: true })
  await expect(client.refresh()).resolves.toMatchObject({ userId: '123' })
})

const sessionReply = (userId = '1001', inventoryEnabled = false) => new Response(JSON.stringify({
  userId, progress: null, authOnly: true, ...(inventoryEnabled ? { inventoryEnabled: true } : {}),
}))

it('discovers inventory only after server authorization and preserves auth-only behavior', async () => {
  const transport = vi.fn<typeof fetch>(async () => sessionReply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: 'discover' })
  await expect(client.signIn()).resolves.toMatchObject({ authOnly: true })
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('disabled')
  expect(transport).toHaveBeenCalledTimes(1)
  transport.mockResolvedValueOnce(sessionReply('1001', true)).mockResolvedValueOnce(progressReply(3))
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 3 } })
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/inventory?backgrounds=1', expect.anything())
  transport.mockResolvedValueOnce(progressReply(4))
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 4 } })
})

it('does not accept an inventory belonging to a different verified Google subject', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(sessionReply('1003', true)).mockResolvedValueOnce(progressReply(1, '1004'))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: 'discover' })
  await expect(client.signIn()).rejects.toThrow('Cloud account changed')
  expect(client.snapshot()).toBeUndefined()
})

it('two clients read updated inventory from the same account without overwriting local data', async () => {
  let revision = 1
  const transport: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/session')) return sessionReply('1001', true)
    if (new URL(String(input)).pathname.endsWith('/paint')) {
      expect(JSON.parse(String(init?.body)).expectedRevision).toBe(revision)
      revision++
    }
    return progressReply(revision)
  }
  const first = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: 'discover' })
  const second = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: 'discover' })
  await first.signIn()
  await second.signIn()
  await first.paint('blue', 'factory')
  expect(second.snapshot()?.progress?.revision).toBe(1)
  await expect(second.refresh()).resolves.toMatchObject({ progress: { revision: 2 } })
})

it('keeps migration eligibility tied to the current account response', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ userId: '1003', progress: null, legacyImportAllowed: true })))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await expect(client.signIn()).resolves.toMatchObject({ legacyImportAllowed: true })
  transport.mockResolvedValueOnce(reply('1003'))
  expect((await client.refresh()).legacyImportAllowed).toBeUndefined()
  transport.mockResolvedValueOnce(reply('1004'))
  expect((await client.signIn()).legacyImportAllowed).toBeUndefined()
})

it('reports a migration authorization failure without treating it as a network failure', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Legacy import is not authorized for this account.' }), { status: 403 }))
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('Legacy import is not authorized')
  expect(client.snapshot()?.progress).toBeNull()
})


function rememberedAccount(initial: string | null = null) {
  let value = initial
  return {
    read: () => value,
    write: vi.fn((userId: string) => { value = userId; return true }),
    clear: vi.fn(() => { value = null; return true }),
  }
}

function returningIdentity() {
  return { ...identity(), requestAutomaticCredential: vi.fn(async () => 'fresh-google-token') }
}

it('remembers only the verified subject and restores a fresh credential after restarting', async () => {
  const remembered = rememberedAccount()
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => progressReply(2))
  const first = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  await first.signIn()
  expect(remembered.read()).toBe('1001')
  expect(remembered.write).toHaveBeenCalledExactlyOnceWith('1001')
  const reopened = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  await expect(reopened.restore()).resolves.toMatchObject({ userId: '1001', progress: { revision: 2 } })
  expect(google.requestCredential).toHaveBeenCalledOnce()
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/inventory?backgrounds=1',
    expect.objectContaining({ headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer fresh-google-token' } }))
})

it('does not request credentials for offline players or after explicit sign-out', async () => {
  const remembered = rememberedAccount()
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  expect(client.canRestore()).toBe(false)
  await expect(client.restore()).resolves.toBeUndefined()
  expect(transport).not.toHaveBeenCalled()
  await client.signIn()
  await client.signOut()
  expect(remembered.read()).toBeNull()
  expect(google.clearCredentialState).toHaveBeenCalledOnce()
  const reopened = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  await expect(reopened.restore()).resolves.toBeUndefined()
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
})

it('keeps Home sync signed out after a failed remembered-account removal until the player retries', async () => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', google, transport, { remembered })
  await client.restore()
  remembered.clear.mockReturnValueOnce(false)
  await expect(client.signOut()).rejects.toThrow('Could not remove')
  expect(google.clearCredentialState).toHaveBeenCalledOnce()
  expect(remembered.read()).toBe('1001')
  expect(client.requiresReconnect()).toBe(true)
  await expect(client.refresh()).rejects.toThrow('Reconnect in Profile')
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(transport).toHaveBeenCalledOnce()
  expect(client.snapshot()).toBeUndefined()

  await client.signOut()
  expect(remembered.read()).toBeNull()
  await expect(client.restore()).resolves.toBeUndefined()
})

it('does not consume a new email code while the old account is still disconnecting its push device', async () => {
  let finish!: () => void
  const disconnect = new Promise<void>(resolve => { finish = resolve })
  const deactivate = vi.fn(async () => { await disconnect; return {} })
  const provider = { ...identity(), requestEmailCode: async () => ({ challengeId: 'first' }),
    verifyEmailCodeCredential: vi.fn(async (id: string) => id) }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async (_url, init) => reply(new Headers(init?.headers).get('Authorization') === 'Bearer first' ? '1001' : '1002'), {
      pushDevice: {
        platform: 'web', state: async () => ({ available: true, permitted: false }),
        requestNotificationPermission: vi.fn(), getToken: vi.fn(), activate: vi.fn(), deactivate,
      },
    })
  const verify = requireFixture(client.verifyEmailCode)
  await expect(verify('first', '123456', false)).resolves.toMatchObject({ userId: '1001' })
  const signingOut = client.signOut()
  expect(client.snapshot()).toBeUndefined()
  await expect(verify('second', '654321', false)).rejects.toThrow('Sign-out')
  expect(provider.verifyEmailCodeCredential).toHaveBeenCalledOnce()
  await expect(client.signIn()).rejects.toThrow('in progress')
  expect(provider.requestCredential).not.toHaveBeenCalled()
  const repeated = client.signOut()
  finish()
  await Promise.all([signingOut, repeated])
  expect(deactivate).toHaveBeenCalledOnce()
  expect(provider.clearCredentialState).toHaveBeenCalledOnce()
  await expect(verify('second', '654321', false)).resolves.toMatchObject({ userId: '1002' })
})

it('never restores a different Google subject and does not request its inventory', async () => {
  const remembered = rememberedAccount('1003')
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => sessionReply('1004', true))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: 'discover', remembered })
  await expect(client.restore()).rejects.toThrow('Cloud account changed')
  expect(transport).toHaveBeenCalledTimes(1)
  expect(client.snapshot()).toBeUndefined()
  expect(remembered.read()).toBe('1003')
})

it('renews once after an expired read and verifies the same account', async () => {
  const remembered = rememberedAccount()
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => progressReply(2))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 401 })).mockResolvedValueOnce(progressReply(3))
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 3 } })
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(transport).toHaveBeenCalledTimes(3)
})

it('does not automatically replay a mutation rejected with an expired credential', async () => {
  const remembered = rememberedAccount()
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 401 }))
  await expect(client.paint('blue', 'factory')).rejects.toThrow('Reconnect')
  expect(transport).toHaveBeenCalledTimes(2)
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(client.snapshot()).toBeUndefined()
  await expect(client.restore()).resolves.toMatchObject({ userId: '1001' })
  expect(transport.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith('/paint'))).toHaveLength(1)
})

it('deduplicates concurrent restoration and ignores a credential returned after sign-out', async () => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  let finish!: (token: string) => void
  google.requestAutomaticCredential.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  const pending = client.restore()
  expect(client.restore()).toBe(pending)
  await client.signOut()
  finish('late-token')
  await expect(pending).rejects.toThrow('Sign-in changed')
  expect(transport).not.toHaveBeenCalled()
  expect(remembered.read()).toBeNull()
  expect(client.snapshot()).toBeUndefined()
})

it('keeps the remembered subject when automatic credentials are unavailable and supports explicit retry', async () => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  google.requestAutomaticCredential.mockRejectedValueOnce(new Error('No Google credential is available.'))
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  await expect(client.restore()).rejects.toThrow('No Google credential')
  expect(remembered.read()).toBe('1001')
  expect(transport).not.toHaveBeenCalled()
  await expect(client.signIn()).resolves.toMatchObject({ userId: '1001' })
})


const revision = 'a'.repeat(64)
const trackId = 'b'.repeat(64)
const trackRevision = (userId = '1001') => ({
  id: revision, trackId, revision, name: 'Test circuit', userId, kind: 'private-track-revision', createdAt: 1, bytes: 10,
})
const backupAccount = (allowed = true) => new Response(JSON.stringify({ userId: '1001', progress: null,
  ...(allowed ? { trackBackupsAllowed: true } : {}) }))

it('uses the verified account to authorize explicit private backup and paginated listing', async () => {
  const transport = vi.fn<typeof fetch>(async () => backupAccount())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response(JSON.stringify(trackRevision())))
  await expect(client.backupTrack('track file')).resolves.toMatchObject({ trackId, revision })
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/tracks/backup', expect.objectContaining({
    method: 'POST', body: 'track file', credentials: 'omit', headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer google-id-token', 'Content-Type': 'text/plain; charset=utf-8' },
  }))
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ items: [trackRevision()], cursor: 'next + page' })))
  await expect(client.listTrackBackups()).resolves.toMatchObject({ items: [{ trackId, revision }], cursor: 'next + page' })
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ items: [] })))
  await client.listTrackBackups('next + page')
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/tracks/library?cursor=next+%2B+page', expect.anything())
})

it('rejects unauthorized or cross-account track backup responses', async () => {
  const transport = vi.fn<typeof fetch>(async () => backupAccount(false))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  await expect(client.listTrackBackups()).rejects.toThrow('unavailable')
  expect(transport).toHaveBeenCalledTimes(1)
  transport.mockResolvedValueOnce(backupAccount())
  await client.refresh()
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ items: [trackRevision('1005')] })))
  await expect(client.listTrackBackups()).rejects.toThrow('Invalid cloud track revision')
  expect(client.snapshot()?.userId).toBe('1001')
})

it('rejects a late track list after switching accounts', async () => {
  const transport = vi.fn<typeof fetch>(async () => backupAccount())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  let finish!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = client.listTrackBackups()
  await client.signOut()
  finish(new Response(JSON.stringify({ items: [trackRevision()] })))
  await expect(pending).rejects.toThrow('Account changed')
})


it('verifies downloaded track content against its immutable revision hash', async () => {
  const content = '{"format":"trackforge-track"}'
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  const transport = vi.fn<typeof fetch>(async () => backupAccount())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response(content))
  await expect(client.restoreTrackBackup(trackId, digest)).resolves.toBe(content)
  transport.mockResolvedValueOnce(new Response(`${content} `))
  await expect(client.restoreTrackBackup(trackId, digest)).rejects.toThrow('checksum')
})


it('submits a stable casual activity ID and never sends another account identity', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const activity = { id: 'race-1', occurredAt: 500, event: { kind: 'race', activities: ['finish'] } } as const
  await client.recordActivity(activity)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/activity?backgrounds=1', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ ...activity, economyProtocol: 1 }),
  }))
})


it('ignores a late cloud inventory response after startup cancellation', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  let complete!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const controller = new AbortController()
  const pending = client.refresh(controller.signal)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/inventory?backgrounds=1',
    expect.objectContaining({ signal: expect.any(AbortSignal) }))
  controller.abort(new Error('Boot deadline'))
  expect(transport.mock.lastCall?.[1]?.signal?.aborted).toBe(true)
  complete(progressReply(2))
  await expect(pending).rejects.toThrow('Boot deadline')
  expect(client.snapshot()?.progress?.revision).toBe(1)
})


it('caches the last verified inventory for five minutes, but explicit refresh still reads the server', async () => {
  let now = 1_800_000_000_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  try {
    const transport = vi.fn<typeof fetch>(async () => progressReply(2))
    const client = new CloudProgressClient('https://game.example/api', identity(), transport)
    expect(client.needsRefresh()).toBe(true)
    await client.signIn()
    expect(client.needsRefresh()).toBe(false)
    now += 299_999
    expect(client.needsRefresh()).toBe(false)
    now += 1
    expect(client.needsRefresh()).toBe(true)
    await client.refresh()
    expect(client.needsRefresh()).toBe(false)
    expect(transport).toHaveBeenCalledTimes(2)
    transport.mockResolvedValueOnce(new Response('', { status: 409 }))
    await expect(client.paint('blue', 'factory')).rejects.toThrow('409')
    expect(client.needsRefresh()).toBe(true)
    await client.signOut()
    expect(client.needsRefresh()).toBe(true)
    expect(client.connectionDiagnostics().credentialExpiresAt).toBeNull()
  } finally { clock.mockRestore() }
})

it('keeps a valid Google ID token and renews only once it expires', async () => {
  let now = 1_800_000_000_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  try {
    const token = (expires: number) => `header.${btoa(JSON.stringify({ exp: expires / 1000 }))}.signature`
    const google = returningIdentity()
    google.requestCredential.mockResolvedValueOnce(token(now + 3600_000))
    google.requestAutomaticCredential.mockImplementationOnce(async () => token(now + 3600_000))
    const transport = vi.fn<typeof fetch>(async () => progressReply(2))
    const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered: rememberedAccount() })
    await client.signIn()
    const originalExpiry = client.connectionDiagnostics().credentialExpiresAt
    now += 3480_000
    expect(client.needsCredentialRenewal()).toBe(false)
    await client.refresh()
    expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
    now += 120_000
    expect(client.needsCredentialRenewal()).toBe(true)
    await client.refresh()
    expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
    expect(transport).toHaveBeenCalledTimes(3)
    expect(client.needsCredentialRenewal()).toBe(false)
    expect(client.connectionDiagnostics().credentialExpiresAt).toBeGreaterThan(requireFixture(originalExpiry))
    expect(client.snapshot()?.userId).toBe('1001')
  } finally { clock.mockRestore() }
})


it('does not open Google UI on navigation and stops automatic retries after cancellation', async () => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => progressReply(2))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered })
  for (let i = 0; i < 3; i++) await expect(client.refresh(undefined, false)).rejects.toThrow('Profile')
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  google.requestAutomaticCredential.mockRejectedValueOnce(new Error('Google sign-in was cancelled.'))
  await expect(client.refresh()).rejects.toThrow('cancelled')
  for (let i = 0; i < 3; i++) await expect(client.refresh()).rejects.toThrow('Reconnect in Profile')
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(remembered.read()).toBe('1001')
  expect(transport).not.toHaveBeenCalled()
  expect(client.requiresReconnect()).toBe(true)
  await expect(client.reconnect()).resolves.toMatchObject({ userId: '1001' })
  expect(google.requestCredential).toHaveBeenCalledOnce()
  expect(remembered.clear).not.toHaveBeenCalled()
  expect(client.requiresReconnect()).toBe(false)
})

it('does not repeat a credential picker when a startup abort leaves the native request pending', async () => {
  const google = returningIdentity()
  let finish!: (token: string) => void
  google.requestAutomaticCredential.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered: rememberedAccount('1001') })
  const abort = new AbortController()
  const startup = client.restore(abort.signal)
  abort.abort(new Error('Startup deadline'))
  await expect(startup).rejects.toThrow('Startup deadline')
  const followup = client.restore()
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  finish('fresh-token')
  await expect(followup).resolves.toMatchObject({ userId: '1001' })
  expect(transport).toHaveBeenCalledTimes(1)
})

it('does not automatically open Google UI when a navigation read returns 401', async () => {
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered: rememberedAccount() })
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 401 }))
  await expect(client.refresh(undefined, false)).rejects.toThrow('Reconnect')
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(client.requiresReconnect()).toBe(true)
})


it.each([404, 503])('retains the failed account route and HTTP %s until a successful reconnect', async status => {
  const google = identity()
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('', { status }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ userId: '1001', progress: null, authOnly: true })))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: 'discover', remembered: undefined, httpOptions: { maxAttempts: 1 } })
  await expect(client.signIn()).rejects.toThrow(`Cloud server temporarily unavailable (session; HTTP ${status})`)
  expect(client.connectionDiagnostics().lastAccountFailure).toEqual({ route: 'session', status })
  expect(client.snapshot()).toBeUndefined()
  expect(google.requestCredential).toHaveBeenCalledOnce()
  await client.signIn()
  expect(client.connectionDiagnostics().lastAccountFailure).toBeUndefined()
})

it.each([404, 429, 503])('retries a returning account after HTTP %s without requesting another Google credential', async status => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => progressReply(2))
    .mockResolvedValueOnce(new Response('', { status }))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered, httpOptions: { maxAttempts: 1 } })
  await expect(client.restore()).rejects.toThrow('temporarily unavailable')
  expect(client.snapshot()).toBeUndefined()
  expect(client.connectionDiagnostics().lastAccountFailure).toEqual({ route: 'inventory', status })
  await expect(client.restore()).resolves.toMatchObject({ userId: '1001', progress: { revision: 2 } })
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(google.requestCredential).not.toHaveBeenCalled()
  expect(transport).toHaveBeenCalledTimes(2)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/inventory?backgrounds=1',
    expect.objectContaining({ headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer fresh-google-token' } }))
  expect(client.connectionDiagnostics().lastAccountFailure).toBeUndefined()
})

it('retries a network failure without opening Google and still rejects an account mismatch', async () => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('Network unavailable'))
    .mockResolvedValueOnce(sessionReply('1005', true))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: 'discover', remembered, httpOptions: { maxAttempts: 1 } })
  await expect(client.restore()).rejects.toThrow('network error')
  await expect(client.reconnect()).rejects.toThrow('Cloud account changed')
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(google.requestCredential).not.toHaveBeenCalled()
  expect(client.snapshot()).toBeUndefined()
  expect(remembered.read()).toBe('1001')
  expect(transport).toHaveBeenCalledTimes(2)
})

it('discards the temporarily retained credential on sign-out', async () => {
  const remembered = rememberedAccount('1001')
  const google = returningIdentity()
  const transport = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered, httpOptions: { maxAttempts: 1 } })
  await expect(client.restore()).rejects.toThrow('503')
  await client.signOut()
  await expect(client.restore()).resolves.toBeUndefined()
  expect(transport).toHaveBeenCalledOnce()
  expect(remembered.read()).toBeNull()
})

it('recovers an account read and a personal-storage read after transient failures without another credential prompt', async () => {
  const google = returningIdentity()
  const account = () => new Response(JSON.stringify({ userId: '1001', progress: null, trackBackupsAllowed: true, personalRecordsAllowed: true }))
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(account())
    .mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(account())
    .mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(Response.json({ items: [] }))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered: rememberedAccount(), httpOptions: { sleep: async () => undefined } })
  await client.signIn()
  await expect(client.refresh()).resolves.toMatchObject({ userId: '1001' })
  await expect(client.listPersonal('ghost')).resolves.toEqual({ items: [] })
  expect(transport).toHaveBeenCalledTimes(5)
  expect(google.requestCredential).toHaveBeenCalledOnce()
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(client.connectionDiagnostics().transport?.recent.map(item => [item.route, item.category])).toEqual([
    ['inventory', 'success'], ['inventory', 'server'], ['inventory', 'success'],
    ['personal-sync', 'network'], ['personal-sync', 'success'],
  ])
})

it('does not retry a failed read with the previous account bearer after switching during backoff', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply('1003'))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(reply('1004'))
  let inBackoff = false
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: false, remembered: undefined, httpOptions: {
    sleep: async () => { inBackoff = true; return new Promise<void>(() => undefined) },
  } })
  await client.signIn()
  const pending = expect(client.refresh()).rejects.toThrow('Account changed')
  await vi.waitFor(() => expect(inBackoff).toBe(true))
  await client.signIn()
  await pending
  expect(client.snapshot()?.userId).toBe('1004')
  expect(transport).toHaveBeenCalledTimes(3)
})


it('reuses a durable same-account credential when startup inventory loading is cancelled', async () => {
  const google = returningIdentity()
  google.requestAutomaticCredential.mockResolvedValue('tf1a.durable-token')
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: false, remembered: rememberedAccount('1001') })
  const abort = new AbortController()
  transport.mockImplementationOnce(async () => {
    abort.abort(new Error('Startup deadline'))
    return progressReply(1)
  })
  await expect(client.restore(abort.signal)).rejects.toThrow('Startup deadline')
  expect(client.snapshot()).toBeUndefined()
  expect(client.connectionDiagnostics().restorePending).toBe(true)
  await expect(client.restore()).resolves.toMatchObject({ userId: '1001' })
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(client.connectionDiagnostics().restorePending).toBeUndefined()
})

it('forgets a deleted cloud account when its remembered device session cannot renew', async () => {
  const google = identity()
  const remembered = { read: () => '1001', write: () => true, clear: vi.fn(() => true) }
  const { SessionUnavailable } = await import('@/application/progression/deviceSession')
  const client = new CloudProgressClient('https://game.example/api', {
    ...google,
    requestAutomaticCredential: async () => { throw new SessionUnavailable(410) },
  }, async () => reply(), { mode: false, remembered })
  await expect(client.restore()).rejects.toThrow('being deleted')
  expect(remembered.clear).toHaveBeenCalledOnce()
  expect(google.clearCredentialState).toHaveBeenCalledOnce()
})

it('uses a separate claim-only route for automatic names and preserves conflict status', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(Response.json({ name: 'Fwenk' }))
  await expect(client.ensurePlayerName('Old Device')).resolves.toBe('Fwenk')
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/profile/name/ensure',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Old Device' }) }))
  transport.mockResolvedValueOnce(new Response('', { status: 409 }))
  await expect(client.ensurePlayerName('Taken')).rejects.toMatchObject({ status: 409 })
  transport.mockResolvedValueOnce(new Response('', { status: 409 }))
  await expect(client.reservePlayerName('Taken')).rejects.toMatchObject({ status: 409 })
})

it.each([CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE])('retains the server quota error through authenticated challenge delivery', async message => {
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '1001', progress: null, trackChallengesAllowed: true }))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(Response.json({ error: message }, { status: 429 }))
  await expect(client.sendTrackChallenge('b4311ce9-984a-4f0a-9158-1e7b91a0b307', '{}', COMMUNITY_POLICY_VERSION)
    .catch(challengeDeliveryMessage)).resolves.toBe(message)
})

it('loads and persists current community consent without repeating the acceptance request', async () => {
  const accepted = (userId: string, version: string = COMMUNITY_POLICY_VERSION) => new Response(JSON.stringify({
    userId, progress: { ledger: newQuestLedger(0), revision: 2, ownedOutfits: [], legacyImported: false },
    acceptedCommunityPolicyVersion: version,
  }))
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  expect(client.snapshot()?.acceptedCommunityPolicyVersion).toBeUndefined()
  transport.mockResolvedValueOnce(accepted('1001'))
  await client.acceptCommunityPolicy()
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/accept-community-policy?backgrounds=1',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ policyVersion: COMMUNITY_POLICY_VERSION }) }))
  await client.acceptCommunityPolicy()
  expect(transport).toHaveBeenCalledTimes(2)
  transport.mockResolvedValueOnce(accepted('1001'))
  const reopened = new CloudProgressClient('https://game.example/api', identity(), transport)
  await reopened.signIn()
  expect(reopened.snapshot()?.acceptedCommunityPolicyVersion).toBe(COMMUNITY_POLICY_VERSION)
  transport.mockResolvedValueOnce(accepted('1005', 'obsolete'))
  await reopened.signIn()
  expect(reopened.snapshot()?.acceptedCommunityPolicyVersion).toBeUndefined()
})

it('recovers a durable live reward after cleanup and rejects a malformed event or unrelated receipt', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const id = '2fe6c525-e061-4ec0-a9de-c7234a285691'
  const transaction = {
    kind: 'paint-transaction', type: 'live-event-reward', schemaVersion: 1, economyVersion: 1,
    id: `paint:event:${id}`, sourceId: `event:${id}`, timestamp: 1000, sequence: 2, delta: { gold: 1 },
  }
  const ledger = newQuestLedger(0)
  const progress = {
    ledger: { ...ledger, balance: 1, inventory: { ...ledger.inventory, gold: 1 } },
    revision: 2, ownedOutfits: [], legacyImported: false,
  }
  const respond = (extra: Record<string, unknown>) =>
    transport.mockResolvedValueOnce(new Response(JSON.stringify({ transaction, progress, ...extra })))
  respond({ event: null })
  await expect(client.claimLiveEvent(id)).rejects.toThrow('Invalid cloud response.')
  respond({ transaction: { ...transaction, sourceId: 'event:other', id: 'paint:event:other' } })
  await expect(client.claimLiveEvent(id)).rejects.toThrow('Invalid cloud response.')
  expect(client.snapshot()?.progress?.revision).toBe(1)
  for (let retry = 0; retry < 2; retry++) {
    respond({})
    await expect(client.claimLiveEvent(id)).resolves.toEqual({ event: undefined, transaction })
    expect(client.snapshot()?.progress?.ledger.inventory.gold).toBe(1)
  }
})

it('fetches the requested Cup revision using the authenticated transport and rejects mismatched payloads', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const week = WEEKLY_CUP_START + 14
  const configuration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'bundled', snapshot: weeklyCup(week) }
  transport.mockResolvedValueOnce(new Response(JSON.stringify(configuration)))
  await expect(client.weeklyCupConfiguration(week)).resolves.toEqual(configuration)
  expect(transport).toHaveBeenLastCalledWith(`https://game.example/api/trackforge/weekly-cup?week=${week}`,
    expect.objectContaining({ method: 'GET', credentials: 'omit', headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer google-id-token' } }))
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ ...configuration, snapshot: weeklyCup(week - 7) })))
  await expect(client.weeklyCupConfiguration(week)).rejects.toThrow('Invalid Weekly Cup configuration.')
  transport.mockResolvedValueOnce(new Response('', { status: 404 }))
  await expect(client.weeklyCupConfiguration(week)).rejects.toThrow('404')
})


it('sends the exact frozen Cup revision with publication without changing legacy requests', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const week = WEEKLY_CUP_START + 14
  const run = { board: 'weekly-v2' as const, week, car: weeklyCup(week).car, difficulty: 'normal' as const,
    rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 20000 })) }
  const revision = 'a'.repeat(64)
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ accepted: true, action: 'publish' })))
  await client.publishCupResult(run, 'Player', undefined, undefined, revision)
  expect(transport).toHaveBeenLastCalledWith(expect.stringContaining('cup-leaderboard?'),
    expect.objectContaining({ body: expect.stringContaining(`"cupRevision":"${revision}"`) }))
})

it('preserves the authoritative featured car from cloud inventory and rejects malformed metadata', async () => {
  const progress = { ledger: newQuestLedger(Date.UTC(2026, 10, 30)), ownedOutfits: [], equippedOutfits: {}, revision: 1, legacyImported: true, featuredPaintCar: 'green' }
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ userId: '1001', progress })))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  expect(await client.signIn()).toMatchObject({ progress: { featuredPaintCar: 'green' } })
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ userId: '1001', progress: { ...progress, featuredPaintCar: 'purple' } })))
  await expect(client.refresh()).rejects.toThrow('Invalid cloud inventory response')
})

it('loads the server-selected current Cup without a nominal week filter and preserves its effective start', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const snapshot = weeklyCup(WEEKLY_CUP_START + 21)
  const configuration = { schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot,
    effectiveWindow: { startsAt: snapshot.startsAt - 86400000, endsAt: snapshot.endsAt } }
  transport.mockResolvedValueOnce(new Response(JSON.stringify(configuration)))
  await expect(client.currentWeeklyCupConfiguration()).resolves.toEqual(configuration)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/weekly-cup', expect.objectContaining({ method: 'GET' }))
})

it('preserves a committed gift receipt when inventory refresh fails', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, { mode: false, remembered: undefined, httpOptions: { sleep: async () => undefined } })
  await client.signIn()
  const gift = { key: 'a'.repeat(32), status: 'claimed', rewardKind: 'paint-can', color: 'red',
    quantity: 1, issuedAt: 1, expiresAt: 1 + INBOX_RETENTION_MS, claimedAt: 2 }
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ gift })))
  transport.mockImplementation(async () => new Response('', { status: 503 }))
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    await expect(client.claimGift(gift.key)).resolves.toEqual({ gift, inventoryRefreshFailed: true })
    expect(client.needsRefresh()).toBe(true)
    expect(log).toHaveBeenCalled()
  } finally { log.mockRestore() }
})

it('returns the committed gift with a refreshed inventory on success', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  const gift = { key: 'a'.repeat(32), status: 'claimed', rewardKind: 'paint-can', color: 'red',
    quantity: 1, issuedAt: 1, expiresAt: 1 + INBOX_RETENTION_MS, claimedAt: 2 }
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ gift })))
  await expect(client.claimGift(gift.key)).resolves.toEqual({ gift, inventoryRefreshFailed: false })
})

it('keeps the player connected when a typed gift is no longer available', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  const account = await client.signIn()
  transport.mockResolvedValueOnce(Response.json({ error: 'Gift is no longer available.' }, { status: 404 }))
  await expect(client.claimGift('a'.repeat(32))).rejects.toMatchObject({ status: 404 })
  expect(client.snapshot()?.userId).toBe(account.userId)
  transport.mockResolvedValueOnce(Response.json({ items: [], pendingCount: 0 }))
  await expect(client.gifts()).resolves.toEqual({ items: [], pendingCount: 0 })
})

it('ends the authenticated session when a typed gift claim detects account deletion', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(Response.json({ error: 'This account is being deleted.' }, { status: 410 }))
  await expect(client.claimGift('a'.repeat(32))).rejects.toThrow('account is being deleted')
  expect(client.snapshot()).toBeUndefined()
})

it('decodes the Cup practice capability, including legacy responses without overriding explicit denial', async () => {
  async function account(flags: Record<string, unknown>) {
    const decoded = await decodeAccountResponse(new Response(JSON.stringify({ userId: '1001', progress: null, ...flags })), 'inventory', () => undefined)
    return buildCloudAccount('inventory', false, decoded)
  }
  expect((await account({ cupPracticeAllowed: true })).cupPracticeAllowed).toBe(true)
  expect((await account({ featureLab: true })).cupPracticeAllowed).toBe(true)
  expect((await account({ cupPracticeAllowed: false, featureLab: true })).cupPracticeAllowed).toBeUndefined()
})

it('retains an active guest when link or explicit Google switch is cancelled', async () => {
  const owner = `guest_${'1'.repeat(32)}`
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: owner, accountKind: 'guest', progress: null }))
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token',
    linkGuestCredential: async () => { throw new Error('conflict') } }
  const client = new CloudProgressClient('https://game.example/api', provider, transport)
  await expect(client.startGuest?.()).resolves.toMatchObject({ userId: owner, accountKind: 'guest' })
  await expect(client.linkGuest?.()).rejects.toThrow('conflict')
  await expect(client.signIn()).rejects.toThrow('conflict')
  expect(client.snapshot()).toMatchObject({ userId: owner, accountKind: 'guest' })
})

it('recovers an ambiguously linked guest only through an explicit same-owner credential', async () => {
  const owner = `guest_${'2'.repeat(32)}`
  let remembered: string | null = owner
  const provider = { ...identity(), recoverLinkedGuestCredential: vi.fn(async (expected: string) => {
    expect(expected).toBe(owner)
    return 'registered-token'
  }) }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async () => Response.json({ userId: owner, accountKind: 'registered', progress: null }),
    { remembered: { read: () => remembered, write: value => { remembered = value; return true }, clear: () => { remembered = null; return true } } })
  await expect(client.recoverLinkedGuest?.()).resolves.toMatchObject({ userId: owner, accountKind: 'registered' })
  expect(provider.recoverLinkedGuestCredential).toHaveBeenCalledOnce()
})

it('does not accept a link completion after sign-out', async () => {
  const owner = `guest_${'3'.repeat(32)}`
  let finish: (value: string) => void = () => undefined
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token',
    linkGuestCredential: () => new Promise<string>(resolve => { finish = resolve }) }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async () => Response.json({ userId: owner, accountKind: 'guest', progress: null }))
  await client.startGuest?.()
  const linking = client.linkGuest?.()
  await client.signOut()
  finish('registered-token')
  await expect(linking).rejects.toThrow('Sign-in changed')
  expect(client.snapshot()).toBeUndefined()
})

it('forgets guest credentials only after explicit confirmation and sign-out', async () => {
  let owner: string | null = `guest_${'4'.repeat(32)}`
  const forget = vi.fn(async () => undefined)
  const provider = { ...identity(), forgetGuestCredential: forget, requestGuestCredential: async () => 'guest-token' }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async () => Response.json({ userId: owner, accountKind: 'guest', progress: null }),
    { remembered: { read: () => owner, write: value => { owner = value; return true }, clear: () => { owner = null; return true } } })
  await client.startGuest?.()
  await expect(client.forgetGuest?.()).rejects.toThrow('Sign out')
  expect(forget).not.toHaveBeenCalled()
  await client.signOut()
  await client.forgetGuest?.()
  expect(owner).toBeNull()
  expect(forget).toHaveBeenCalledOnce()
})

const choiceOwner = `guest_${'5'.repeat(32)}`
const choiceComparison = {
  guest: { userId: choiceOwner, xp: 100, cans: 20, legendary: 1, revision: 4 },
  existing: { userId: '123', xp: 200, cans: 30, legendary: 2, revision: 8 },
}
it.each(['guest', 'existing'] as const)('connects the explicitly selected %s account', async choice => {
  let remembered: string | null = null
  const selected = choiceComparison[choice].userId
  const choose = vi.fn(async () => 'selected-token')
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token',
    linkGuestCredential: async () => { throw new Error('conflict') }, chooseGuestAccountCredential: choose }
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    const token = new Headers(init?.headers).get('Authorization')
    return Response.json(token === 'Bearer guest-token'
      ? { userId: choiceOwner, accountKind: 'guest', progress: null }
      : { userId: selected, accountKind: 'registered', progress: null })
  })
  const client = new CloudProgressClient('https://game.example/api', provider, transport, {
    remembered: { read: () => remembered, write: value => { remembered = value; return true }, clear: () => { remembered = null; return true } },
  })
  await client.startGuest?.()
  const epoch = client.accountEpoch()
  await expect(client.chooseGuestAccount?.(choice, choiceComparison)).resolves.toMatchObject({ userId: selected, accountKind: 'registered' })
  expect(choose).toHaveBeenCalledWith(choiceOwner, 'guest-token', choice, choiceComparison)
  expect(remembered).toBe(selected)
  expect(client.accountEpoch()).toBeGreaterThan(epoch)
  expect(client.snapshot()).toMatchObject({ userId: selected, accountKind: 'registered' })
})

it('preserves the guest when a choice fails or belongs to another owner', async () => {
  const choose = vi.fn(async () => { throw new Error('cancelled') })
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token', chooseGuestAccountCredential: choose }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async () => Response.json({ userId: choiceOwner, accountKind: 'guest', progress: null }))
  await client.startGuest?.()
  const epoch = client.accountEpoch()
  await expect(client.chooseGuestAccount?.('guest', { ...choiceComparison, guest: { ...choiceComparison.guest, userId: `guest_${'6'.repeat(32)}` } })).rejects.toThrow('matching guest')
  expect(choose).not.toHaveBeenCalled()
  expect(client.accountEpoch()).toBe(epoch)
  await expect(client.chooseGuestAccount?.('existing', choiceComparison)).rejects.toThrow('cancelled')
  expect(client.snapshot()).toMatchObject({ userId: choiceOwner, accountKind: 'guest' })
  expect(client.accountEpoch()).toBeGreaterThan(epoch)
  await expect(client.refresh()).resolves.toMatchObject({ userId: choiceOwner, accountKind: 'guest' })
})

it('rejects a late account selection after sign-out', async () => {
  let finish: (value: string) => void = () => undefined
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token',
    chooseGuestAccountCredential: () => new Promise<string>(resolve => { finish = resolve }) }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async () => Response.json({ userId: choiceOwner, accountKind: 'guest', progress: null }))
  await client.startGuest?.()
  const choosing = client.chooseGuestAccount?.('existing', choiceComparison)
  await client.signOut()
  finish('selected-token')
  await expect(choosing).rejects.toThrow('Sign-in changed')
  expect(client.snapshot()).toBeUndefined()
})

it('rejects a selected owner returned as a guest', async () => {
  let remembered: string | null = null
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token', chooseGuestAccountCredential: async () => 'selected-token' }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async (_url, init) => Response.json(new Headers(init?.headers).get('Authorization') === 'Bearer guest-token'
      ? { userId: choiceOwner, accountKind: 'guest', progress: null }
      : { userId: '123', accountKind: 'guest', progress: null }), {
      remembered: { read: () => remembered, write: value => { remembered = value; return true }, clear: () => { remembered = null; return true } },
    })
  await client.startGuest?.()
  await expect(client.chooseGuestAccount?.('existing', choiceComparison)).rejects.toThrow()
  expect(client.snapshot()).toBeUndefined()
})

it('recovers a confirmed choice after remembering the selected owner fails', async () => {
  let remembered: string | null = null
  let canWrite = true
  const choose = vi.fn(async () => 'selected-token')
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token', chooseGuestAccountCredential: choose }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async (_url, init) => Response.json(new Headers(init?.headers).get('Authorization') === 'Bearer guest-token'
      ? { userId: choiceOwner, accountKind: 'guest', progress: null }
      : { userId: '123', accountKind: 'registered', progress: null }), {
      remembered: { read: () => remembered, write: value => { if (!canWrite) return false; remembered = value; return true },
        clear: () => { remembered = null; return true } },
    })
  await client.startGuest?.()
  canWrite = false
  await expect(client.chooseGuestAccount?.('existing', choiceComparison)).rejects.toThrow('Could not remember')
  expect(client.snapshot()).toBeUndefined()
  canWrite = true
  await expect(client.reconnect()).resolves.toMatchObject({ userId: '123', accountKind: 'registered' })
  expect(remembered).toBe('123')
  expect(choose).toHaveBeenCalledOnce()
})

it('advances the account epoch when a guest links successfully', async () => {
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token', linkGuestCredential: async () => 'linked-token' }
  const client = new CloudProgressClient('https://game.example/api', provider,
    async (_url, init) => Response.json({ userId: choiceOwner,
      accountKind: new Headers(init?.headers).get('Authorization') === 'Bearer guest-token' ? 'guest' : 'registered', progress: null }))
  await client.startGuest?.()
  const epoch = client.accountEpoch()
  await expect(client.linkGuest?.()).resolves.toMatchObject({ userId: choiceOwner, accountKind: 'registered' })
  expect(client.accountEpoch()).toBeGreaterThan(epoch)
})

it('fences a pending Career request while a guest links, and ignores its late 401', async () => {
  const owner = `guest_${'5'.repeat(32)}`
  let finishOld!: (response: Response) => void
  let finishLink!: (token: string) => void
  const provider = { ...identity(), requestGuestCredential: async () => 'guest-token',
    linkGuestCredential: () => new Promise<string>(resolve => { finishLink = resolve }) }
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/driver-finish')) return new Promise<Response>(resolve => { finishOld = resolve })
    const registered = new Headers(init?.headers).get('Authorization') === 'Bearer registered-token'
    return Response.json({ userId: owner, accountKind: registered ? 'registered' : 'guest', progress: null })
  })
  const client = new CloudProgressClient('https://game.example/api', provider, fetcher)
  await client.startGuest?.()
  const finish = { raceId: '00000000-0000-4000-8000-000000000000', elapsedMs: 20_000,
    competitiveWin: true, recoveryFree: true, ghostBeaten: false }
  const old = client.finishCareerRace(finish).catch(error => error)
  await vi.waitFor(() => expect(finishOld).toBeDefined())
  const linking = client.linkGuest?.()
  await expect(client.finishCareerRace(finish)).rejects.toThrow('Account linking in progress')
  finishLink('registered-token')
  await expect(linking).resolves.toMatchObject({ userId: owner, accountKind: 'registered' })
  finishOld(new Response('', { status: 401 }))
  await expect(old).resolves.toBeInstanceOf(Error)
  await expect(client.refresh()).resolves.toMatchObject({ userId: owner, accountKind: 'registered' })
  expect(client.snapshot()).toMatchObject({ userId: owner, accountKind: 'registered' })
})

it('accepts either pass wire version and rejects ambiguous or malformed rewards', () => {
  const ledger = newQuestLedger(FORGE_PASS.startsAt)
  const base = { ledger, ownedOutfits: [], revision: 1, legacyImported: false }
  const legacy = { seasonId: FORGE_PASS.id, days: [ledger.daily.id + 4], spins: [] }
  const current = { ...legacy, days: [ledger.daily.id], cups: [20815],
    spins: [{ seasonId: FORGE_PASS.id, day: 2, lane: 'free', color: 'gold' }] }
  expect(decodeProgress({ ...base, forgePass: legacy })?.forgePass).toEqual(legacy)
  expect(decodeProgress({ ...base, forgePassV2: current })?.forgePass).toEqual(current)
  expect(decodeProgress({ ...base, forgePass: legacy, forgePassV2: current })).toBeUndefined()
  expect(decodeProgress({ ...base, forgePassV2: { ...current, cups: [] } })).toBeUndefined()
  expect(decodeProgress({ ...base, forgePassV2: null })).toBeUndefined()
})
