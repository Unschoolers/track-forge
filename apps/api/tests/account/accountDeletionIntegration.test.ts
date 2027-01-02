import { purgeAccountData } from '../../src/account/accountPurge.js'
import { processAccountArchive } from '../../src/account/archiveDeletionWorker.js'
import { ARCHIVE_RETENTION_MS, scheduledAccountArchive, type StoredAccountArchive } from '../../src/account/accountArchiveContract.js'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { HttpRequest, InvocationContext, Timer } from '@azure/functions'
import { OAuth2Client } from 'google-auth-library'
import { afterEach, expect, it, vi } from 'vitest'
import { accountDeletionHandler, processAccountDeletions } from '../../src/account/accountDeletionRoutes.js'
import { accountDeletionEnabled } from '../../src/account/accountDeletionStore.js'
import { DELETION_FENCE_MS, DELETION_GRACE_MS, deletionJobId } from '../../src/account/accountDeletionContract.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { issueSession, sessionStore } from '../../src/auth/deviceSessions.js'
import { deviceSessionHandler } from '../../src/auth/deviceSessionRoutes.js'
import { personalSyncHandler } from '../../src/tracks/personalSync.js'
import { racerDialogueMemoryHandler } from '../../src/dialogue/racerDialogueMemoryRoutes.js'
import { BUNDLED_RACERS } from '../../../../src/domain/dialogue/identity.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { newCupLifecycle, reserveCupProofWriter } from '../../../../src/domain/race/cupLifecycle.js'
import { cupWeekPartition, cupSnapshotRevision, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { cupProofReservation, newCupProofAdmission } from '../../src/cups/cupProofAdmissionStore.js'
import { cupProofWriterToken } from '../../src/cups/cupProofGate.js'
import { createCupAttempt, cupRoundAuthorization } from '../../src/cups/cupAttempt.js'
import { newOrderedCupAttempt, issueOrderedCupSession, bindOrderedCupProof } from '../../src/cups/cupOrderedAttempt.js'
import { verifiedCupScoreAddress } from '../../src/cups/cupVerifiedScoreRetirement.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'
import { publicTrackVoteId } from '../../src/marketplace/trackMarketplace.js'
import { PUSH_DEVICE_KIND, pushDeviceId } from '../../src/notifications/pushDeviceIdentity.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn(), timer: vi.fn() } }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs() })
const clientId = '123-example.apps.googleusercontent.com'
const origin = 'https://game.example'
const owner = '111'
const other = '222'
const timerInterval = 5 * 60_000
// These fixtures exercise legacy Cup records and their lifecycle before the
// dedicated Cup storage cutover. Keep their clock independent of the CI date.
function freezeLegacyClock() {
  // The Google verifier uses new Date() as well as Date.now().
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.UTC(2026, 11, 14, 12))
  return Date.now()
}
const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const context = { error: vi.fn() } as unknown as InvocationContext

function googleToken(sub: string) {
  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const token = `${encode({ alg: 'RS256', kid: 'key' })}.${encode({
    aud: clientId, iss: 'https://accounts.google.com', sub, iat: now, exp: now + 3600,
  })}`
  return `${token}.${sign('RSA-SHA256', Buffer.from(token), key.privateKey).toString('base64url')}`
}

function request(token: string | undefined, body: unknown, urlOrigin?: string, method = 'POST') {
  return {
    method, headers: new Headers({ ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(urlOrigin ? { Origin: urlOrigin } : {}) }),
    query: new URLSearchParams({ kind: 'track' }), text: async () => JSON.stringify(body),
  } as unknown as HttpRequest
}

type Item = Record<string, unknown> & { id: string; _etag?: string }
type AccountBatchOperation = { operationType: 'Create'; resourceBody: Item } |
  { operationType: 'Delete'; id: string; ifMatch?: string } |
  { operationType: 'Replace'; id: string; ifMatch: string; resourceBody: Item } |
  { operationType: 'Patch'; id: string; ifMatch: string; resourceBody: { operations: { op: string; path: string; value: unknown }[] } }

function batchReplacement(op: AccountBatchOperation, current: Item | undefined): Item | undefined {
  if (op.operationType === 'Create') {
    if (current) throw { statusCode: 409 }
    return op.resourceBody
  }
  if (!current) throw { statusCode: 404 }
  if (op.ifMatch !== undefined && current._etag !== op.ifMatch) throw { statusCode: 412 }
  if (op.operationType === 'Delete') return
  if (op.operationType === 'Replace') return op.resourceBody
  const [patch, epoch] = op.resourceBody.operations
  if (patch?.op !== 'set') throw new Error('Unexpected account deletion patch.')
  if (patch.path === '/score' && epoch?.op === 'set' && epoch.path === '/voteEpoch') {
    return { ...current, score: patch.value, voteEpoch: epoch.value }
  }
  if (patch.path === '/state') return { ...current, state: patch.value }
  if (patch.path !== '/accountDeletionRequestedAt') throw new Error('Unexpected account deletion patch.')
  return { ...current, accountDeletionRequestedAt: patch.value }
}

const fields = { players: 'userId', tracks: 'trackId', records: 'leaderboardId', ghosts: 'ghostId', sessions: 'id', inbox: 'userId' } as const
type Name = keyof typeof fields

function setup() {
  vi.stubEnv('TRACKFORGE_ACCOUNT_CREATION_KEY', 'a'.repeat(64))
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ACCOUNT_DELETION_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ACCOUNT_DELETION_WEB_ORIGIN', origin)
  vi.stubEnv('TRACKFORGE_GOOGLE_CLIENT_ID', clientId)
  vi.stubEnv('COSMOSDB_ENDPOINT', 'https://cosmos.example/')
  vi.stubEnv('TRACKFORGE_COSMOS_DATABASE_ID', 'trackforge-prod')
  vi.spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync').mockResolvedValue({
    certs: { key: key.publicKey.export({ type: 'spki', format: 'pem' }).toString() }, format: 'PEM',
  } as Awaited<ReturnType<OAuth2Client['getFederatedSignonCertsAsync']>>)
  const rows = { players: new Map(), tracks: new Map(), records: new Map(), ghosts: new Map(), sessions: new Map(), inbox: new Map() } as Record<Name, Map<string, Item>>
  let revision = 0
  const mapKey = (partition: unknown, id: string) => `${partition}:${id}`
  const seed = (name: Name, row: Item) => {
    rows[name].set(mapKey(row[fields[name]], row.id), { ...row, _etag: String(++revision) })
  }
  const failDelete = new Set<string>()
  const lostReplace = new Set<string>()
  const queries: { name: Name; after: unknown; limit: number }[] = []
  let emptyPageBeforeResults = false
  let rejectMissingPointReads = false
  let mutations = 0
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({
    read: async () => ({ resource: { id: name } }),
    items: {
      create: async (row: Item) => {
        if (rows[name].has(mapKey(row[fields[name]], row.id))) throw { statusCode: 409 }
        seed(name, row)
      },
      query: (spec: { query: string; parameters: { name: string; value: unknown }[] }, options: { partitionKey?: string; maxItemCount?: number } = {}) => {
        const params = Object.fromEntries(spec.parameters.map(p => [p.name, p.value]))
        let items = [...rows[name].values()].filter(row => !options.partitionKey || row[fields[name]] === options.partitionKey)
        if (spec.query.includes('ARRAY_CONTAINS(c.members, @member)')) items = items.filter(row => row.kind === 'announcement-audience' && Array.isArray(row.members) && row.members.includes(params['@member']))
        else if (spec.query.includes('c.kind = "track-challenge" AND c.owner = @user')) items = items.filter(row => row.kind === 'track-challenge' && row.owner === params['@user'])
        else if (spec.query.includes('c.nextAttempt')) items = items.filter(row => row.kind === params['@kind'] && Number(row.nextAttempt) <= Number(params['@now']))
          .sort((a, b) => Number(a.nextAttempt) - Number(b.nextAttempt)).slice(0, 4)
        else if (spec.query.includes('NOT IS_DEFINED(c.userId)')) items = items.filter(row => row.kind === params['@kind'] && (row.userId === undefined || row.userId === params['@user']))
        else if (params['@registry']) items = items.filter(row => row.userId === params['@registry'] && row.owner === params['@user'])
        else if (name === 'tracks' && params['@id'] === 'published') items = items.filter(row => row.id === 'published')
        else if (params['@id']) items = items.filter(row => row.ghostId === params['@id'] && row.kind === params['@kind'])
        else items = items.filter(row => row.userId === params['@user'] && (params['@kind'] === undefined || row.kind === params['@kind']))
        if (spec.query.includes('NOT IS_DEFINED(c.erasureComplete)')) items = items.filter(row => row.erasureComplete === undefined)
        if (params['@week'] !== undefined) items = items.filter(row => row.week === params['@week'])
        const excludedIds = [...spec.query.matchAll(/c\.id\s*(?:!=|<>)\s*(@\w+)/g)].map(match => match[1])
        for (const excludedId of excludedIds) if (excludedId) items = items.filter(row => row.id !== params[excludedId])
        const after = params['@after']
        if (typeof after === 'string') items = items.filter(row => row.id > after)
        if (spec.query.includes('ORDER BY c.id')) items.sort((a, b) => a.id < b.id ? -1 : Number(a.id > b.id))
        let offset = 0
        let empty = emptyPageBeforeResults && items.length > 0
        return {
          fetchAll: async () => ({ resources: spec.query.includes('VALUE c.id') ? items.map(row => row.id) : structuredClone(items) }),
          fetchNext: async () => {
            const limit = options.maxItemCount ?? items.length
            queries.push({ name, after, limit })
            if (empty) {
              empty = false
              return { resources: [] }
            }
            const resources = structuredClone(items.slice(offset, offset + limit))
            offset += limit
            return { resources }
          },
          hasMoreResults: () => empty || offset < items.length,
        }
      },
      batch: async (operations: AccountBatchOperation[], partition: string) => {
        const staged = new Map(rows[name])
        for (const op of operations) {
          const id = op.operationType === 'Create' ? op.resourceBody.id : op.id
          const address = mapKey(partition, id)
          const row = batchReplacement(op, staged.get(address))
          if (row) staged.set(address, { ...row, _etag: String(++revision) })
          else staged.delete(address)
        }
        rows[name] = staged
        if (!operations.some(op => op.operationType === 'Create' && op.resourceBody.kind === 'session-observation')) mutations++
        return { result: operations.map(() => ({ statusCode: 200 })), headers: { 'x-ms-session-token': String(revision) } }
      },
    },
    item: (id: string, partition: string) => ({
      read: async () => {
        const resource = rows[name].get(mapKey(partition, id))
        if (!resource && rejectMissingPointReads) throw { statusCode: 404 }
        if (!resource && name === 'inbox' && id === 'lifecycle-v1') return { statusCode: 404, resource: undefined }
        return { resource }
      },
      replace: async (row: Item, options: { accessCondition: { condition: string } }) => {
        const address = mapKey(partition, id)
        if (rows[name].get(address)?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
        if (lostReplace.delete(address)) throw { statusCode: 412 }
        seed(name, row)
      },
      delete: async (options: { accessCondition: { condition: string } }) => {
        const address = mapKey(partition, id)
        if (failDelete.has(address)) throw { statusCode: 412 }
        if (!rows[name].has(address)) throw { statusCode: 404 }
        if (rows[name].get(address)?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
        rows[name].delete(address)
        mutations++
      },
    }),
  }) as unknown as ReturnType<typeof cosmosContainer>)
  const timer = (_event = {} as Timer) => processAccountDeletions(_event, context)
  const marker = (sub = owner) => rows.players.get(mapKey(sub, deletionJobId))
  return { rows, seed, timer, marker, failDelete, lostReplace, queries, mutations: () => mutations,
    precedeResultsWithEmptyPage: () => { emptyPageBeforeResults = true },
    return404ForMissingPointReads: () => { rejectMissingPointReads = true } }
}

it('accepts deletion from the public site, blocks sync and refresh, and removes only the requesting owner', async () => {
  const { rows, seed, timer, marker } = setup()
  let now = freezeLegacyClock()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const config = getConfig()
  const device = await issueSession(sessionStore(config), owner, now)
  const secondDevice = await issueSession(sessionStore(config), other, now)
  const ownerPush = pushDeviceId('owner-push-token')
  const otherPush = pushDeviceId('other-push-token')
  seed('sessions', { id: ownerPush, userId: owner, kind: PUSH_DEVICE_KIND })
  seed('sessions', { id: otherPush, userId: other, kind: PUSH_DEVICE_KIND })
  const syncKey = (sub: string) => digest(JSON.stringify(['personal-sync', sub]))
  const board = digest('cup')
  const rankedBoard = digest('ranked')
  for (const sub of [owner, other]) {
    seed('players', { id: 'progress', userId: sub })
    seed('players', { id: `owner:${digest(sub)}`, userId: 'player-name-registry-v1', kind: 'player-name-owner', owner: sub })
    seed('players', { id: `name:${digest(sub)}`, userId: 'player-name-registry-v1', kind: 'player-name-reservation', owner: sub })
    seed('tracks', { id: digest('track'), trackId: syncKey(sub), userId: sub, kind: 'personal-sync' })
    if (sub === owner) seed('tracks', { id: 'published', trackId: digest(JSON.stringify(['public-track-v1', sub, 'local-track'])),
      userId: sub, localTrackId: 'local-track', kind: 'public-track' })
    seed('records', { id: digest('score'), leaderboardId: syncKey(sub), userId: sub, kind: 'personal-sync' })
    seed('records', { id: digest(sub), leaderboardId: digest('arcade-board'), userId: sub, kind: 'arcade-best' })
    seed('ghosts', { id: digest('ghost'), ghostId: syncKey(sub), userId: sub, kind: 'personal-sync' })
    seed('records', { id: digest(JSON.stringify(['casual-cup-best', board, sub])), leaderboardId: board, kind: 'casual-cup-best' })
    const ranked = digest(JSON.stringify(['player', sub]))
    seed('records', { id: ranked, leaderboardId: rankedBoard, userId: sub, kind: 'verified-best' })
    seed('ghosts', { id: digest('v1'), ghostId: digest(JSON.stringify([rankedBoard, ranked])), kind: 'verified-ghost' })
    seed('ghosts', { id: digest('v2'), ghostId: digest(JSON.stringify([rankedBoard, ranked])), kind: 'verified-ghost' })
  }
  seed('records', { id: 'cup-podium-final-v1', leaderboardId: board, kind: 'cup-podium-final' })
  seed('inbox', { id: 'challenge:incoming', userId: owner, owner: other, kind: 'track-challenge' })
  seed('inbox', { id: 'challenge:outgoing', userId: other, owner, kind: 'track-challenge' })
  seed('inbox', { id: 'challenge:unrelated', userId: other, owner: '333', kind: 'track-challenge' })
  const legacyToken = googleToken(owner)
  const memoryRequest = (token: string) => ({ ...request(token, { entries: [{
    id: '00000000-0000-4000-8000-000000000001', at: now, story: 'late-apex', tone: 'optimistic', voice: 'cool',
  }] }), params: { id: BUNDLED_RACERS.blue } })
  expect((await racerDialogueMemoryHandler(memoryRequest(device.accessToken), context)).status).toBe(200)
  expect((await racerDialogueMemoryHandler(memoryRequest(secondDevice.accessToken), context)).status).toBe(200)
  expect((await accountDeletionHandler(request(undefined, {}, undefined, 'GET'), context)).status).toBe(200)
  expect((await accountDeletionHandler(request(undefined, { confirm: true }, origin), context)).status).toBe(401)
  expect((await accountDeletionHandler(request(legacyToken, { confirm: true, userId: other }, origin), context)).status).toBe(400)
  expect((await accountDeletionHandler(request(legacyToken, { confirm: true }, 'https://unknown.example'), context)).status).toBe(403)
  const pending = await accountDeletionHandler(request(legacyToken, { confirm: true }, origin), context)
  expect(pending.status).toBe(202)
  expect(marker()?.userId).toBe(owner)
  const id = device.refreshToken.split('.')[1]
  const secret = () => randomBytes(32).toString('base64url')
  const refresh = { refreshToken: device.refreshToken, nextRefreshToken: `tf1r.${id}.${secret()}`, nextAccessToken: `tf1a.${id}.${secret()}` }
  const [oldClient, sessionClient, renewal, issueAgain, repeat] = await Promise.all([
    personalSyncHandler(request(legacyToken, {}), context),
    personalSyncHandler(request(device.accessToken, {}), context),
    deviceSessionHandler('refresh')(request(undefined, refresh), context),
    deviceSessionHandler('exchange')(request(legacyToken, {}), context),
    accountDeletionHandler(request(device.accessToken, { confirm: true }), context),
  ])
  expect([oldClient.status, sessionClient.status, renewal.status, issueAgain.status, repeat.status]).toEqual([410, 410, 410, 410, 202])
  expect((await racerDialogueMemoryHandler(memoryRequest(device.accessToken), context)).status).toBe(410)
  await timer()
  expect(rows.players.get(`${owner}:progress`)).toBeDefined()
  now += DELETION_GRACE_MS + 1
  await timer()
  for (let i = 0; i < 3 && marker()?.releaseAfter === null; i++) {
    now += timerInterval
    await timer()
  }
  expect(marker()?.releaseAfter).toBe(now + DELETION_FENCE_MS)
  expect(rows.players.get(`${owner}:progress`)).toBeUndefined()
  expect(rows.players.get(`${other}:progress`)).toBeDefined()
  const memoryId = `racer-dialogue-memory:${BUNDLED_RACERS.blue}`
  expect(rows.players.has(`${owner}:${memoryId}`)).toBe(false)
  expect(rows.players.has(`${other}:${memoryId}`)).toBe(true)
  expect(rows.records.get(`${board}:cup-podium-final-v1`)).toBeDefined()
  expect(rows.records.has(`${digest('arcade-board')}:${digest(owner)}`)).toBe(false)
  expect(rows.records.has(`${digest('arcade-board')}:${digest(other)}`)).toBe(true)
  expect(rows.records.size).toBe(5)
  expect(rows.ghosts.size).toBe(3)
  expect(rows.tracks.size).toBe(1)
  expect([...rows.tracks.values()].some(row => row.kind === 'public-track' && row.userId === owner)).toBe(false)
  expect(rows.sessions.size).toBe(2)
  expect(rows.sessions.has(`${ownerPush}:${ownerPush}`)).toBe(false)
  expect(rows.sessions.has(`${otherPush}:${otherPush}`)).toBe(true)
  expect([...rows.inbox.keys()]).toEqual([`${other}:challenge:unrelated`])
  expect((await personalSyncHandler(request(legacyToken, {}), context)).status).toBe(410)
  expect((await personalSyncHandler(request(device.accessToken, {}), context)).status).toBe(401)
  expect((await personalSyncHandler(request(secondDevice.accessToken, {}), context)).status).not.toBe(410)

  // Represent any late-admitted write and ensure it cannot survive the release sweep.
  seed('players', { id: 'late-write', userId: owner })
  now += DELETION_FENCE_MS + 1
  await timer()
  expect(rows.players.get(`${owner}:late-write`)).toBeUndefined()
  expect(marker()).toBeUndefined()
  expect((await personalSyncHandler(request(legacyToken, {}), context)).status).toBe(401)
})

it('backs off failed jobs and still processes the following owner', async () => {
  const { rows, seed, timer, marker, failDelete } = setup()
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  for (const sub of [owner, other]) {
    seed('players', { id: 'progress', userId: sub })
    expect((await accountDeletionHandler(request(googleToken(sub), { confirm: true }, origin), context)).status).toBe(202)
  }
  failDelete.add(`${owner}:progress`)
  now += DELETION_GRACE_MS
  await timer()
  expect(marker()?.failures).toBe(1)
  expect(marker()?.nextAttempt).toBe(now + 5 * 60_000)
  expect(marker(other)?.releaseAfter).toBe(now + DELETION_FENCE_MS)
  expect(rows.players.get(`${other}:progress`)).toBeUndefined()
  expect(rows.players.get(`${owner}:progress`)).toBeDefined()
  expect(accountDeletionEnabled()).toBe(true)
})

async function advanceDeletionUntil(timer: () => Promise<unknown>, advanceClock: () => void, done: () => boolean, limit: number): Promise<void> {
  for (let attempt = 0; attempt < limit && !done(); attempt++) {
    advanceClock()
    await timer()
  }
}
function expectVoteErasedOnce(tracks: ReturnType<typeof setup>['rows']['tracks'], ids: readonly string[], voter: string): void {
  for (const id of ids) {
    expect(tracks.get(`${id}:published`)?.score).toBe(2)
    expect(tracks.has(`${id}:${publicTrackVoteId(voter)}`)).toBe(false)
  }
}

it('resumes a paged legacy scan and reconciles votes once while other owners progress', async () => {
  const { rows, seed, timer, marker, queries, mutations, failDelete, precedeResultsWithEmptyPage } = setup()
  let now = freezeLegacyClock()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const ownerToken = googleToken(owner)
  precedeResultsWithEmptyPage()
  const unrelated = '333'
  const ownerCupKeys = new Set<string>()
  const unrelatedCupKeys = new Set<string>()
  for (let i = 0; i < 140; i++) {
    const board = digest(`legacy-board-${i}`)
    const sub = i % 5 === 0 ? owner : unrelated
    const id = digest(JSON.stringify(['casual-cup-best', board, sub]))
    seed('records', { id, leaderboardId: board, kind: 'casual-cup-best' })
    const keys = sub === owner ? ownerCupKeys : unrelatedCupKeys
    keys.add(`${board}:${id}`)
  }
  for (const sub of [owner, other]) {
    seed('players', { id: 'progress', userId: sub })
    const token = sub === owner ? ownerToken : googleToken(other)
    expect((await accountDeletionHandler(request(token, { confirm: true }, origin), context)).status).toBe(202)
  }
  const otherSession = 'ab'.repeat(16)
  seed('sessions', { id: otherSession, userId: other, kind: 'device-session' })
  const votedTracks = ['first', 'second'].map(value => digest(value))
  const ownedTracks = ['third', 'fourth'].map(value => digest(value))
  for (const trackId of votedTracks) {
    seed('tracks', { id: 'published', kind: 'public-track', trackId, userId: unrelated, score: 3 })
    seed('tracks', { id: publicTrackVoteId(owner), kind: 'public-track-vote', trackId, userId: owner, epoch: trackId, value: 1 })
  }
  for (const trackId of ownedTracks) seed('tracks', { id: 'published', kind: 'public-track', trackId, userId: owner })
  const permanentCode = 'ABCDE'
  seed('tracks', { id: 'public-code-index', trackId: `public-code:${permanentCode}`, kind: 'public-track-code-index',
    code: permanentCode, ownerTrackId: ownedTracks[0], userId: owner })
  seed('tracks', { id: 'public-code-claim', trackId: ownedTracks[0], kind: 'public-track-code-claim',
    code: permanentCode, userId: owner })
  failDelete.add(`${owner}:progress`)
  now += DELETION_GRACE_MS
  const before = mutations()
  await timer()
  expect(rows.sessions.has(`${otherSession}:${otherSession}`)).toBe(false)
  expect(marker()?.checkpoint).toEqual(expect.objectContaining({ cursor: expect.any(String) }))
  expect(marker()?.releaseAfter).toBeNull()
  expect(mutations() - before).toBeLessThan(ownerCupKeys.size)
  expect(queries.every(query => query.limit <= 25)).toBe(true)
  const afterInitialSlice = queries.length
  await advanceDeletionUntil(timer, () => { now += timerInterval }, () => marker()?.failures !== 0, 30)
  expect(marker()?.failures).toBe(1)
  expect(queries.slice(afterInitialSlice).some(query => query.name === 'records' && typeof query.after === 'string')).toBe(true)
  expect([...ownerCupKeys].some(key => rows.records.has(key))).toBe(false)
  expect(new Set(rows.records.keys())).toEqual(unrelatedCupKeys)
  expectVoteErasedOnce(rows.tracks, votedTracks, owner)
  expect(ownedTracks.every(trackId => !rows.tracks.has(`${trackId}:published`))).toBe(true)
  expect(rows.tracks.get(`public-code:${permanentCode}:public-code-index`))
    .toMatchObject({ code: permanentCode, kind: 'public-track-code-index' })
  expect(rows.tracks.get(`public-code:${permanentCode}:public-code-index`)).not.toHaveProperty('ownerTrackId')
  expect(rows.tracks.get(`public-code:${permanentCode}:public-code-index`)).not.toHaveProperty('userId')
  expect(rows.tracks.has(`${ownedTracks[0]}:public-code-claim`)).toBe(false)
  expect((await personalSyncHandler(request(ownerToken, {}), context)).status).toBe(410)

  failDelete.clear()
  await advanceDeletionUntil(timer, () => { now += timerInterval }, () => marker()?.releaseAfter !== null, 10)
  expect(marker()?.releaseAfter).toBe(now + DELETION_FENCE_MS)
  expect(marker()?.checkpoint).toBeUndefined()
  expectVoteErasedOnce(rows.tracks, votedTracks, owner)
})

it.each(['no resource', '404'])('resumes a verified board after a lost checkpoint write and a missing pointer read returning %s', async missing => {
  const { rows, seed, timer, marker, lostReplace, return404ForMissingPointReads } = setup()
  if (missing === '404') return404ForMissingPointReads()
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const recordId = digest(JSON.stringify(['player', owner]))
  const otherRecordId = digest(JSON.stringify(['player', other]))
  const boards = ['ranked-a', 'ranked-b'].map(digest)
  const ghostPartition = (board: string, id = recordId) => digest(JSON.stringify([board, id]))
  for (const board of boards) {
    seed('records', { id: recordId, leaderboardId: board, userId: owner, kind: 'verified-best' })
    seed('records', { id: otherRecordId, leaderboardId: board, userId: other, kind: 'verified-best' })
    seed('ghosts', { id: digest('retained'), ghostId: ghostPartition(board, otherRecordId), kind: 'verified-ghost' })
    for (let i = 0; i < 54; i++) {
      seed('ghosts', { id: digest(`saved-version-${i}`), ghostId: ghostPartition(board), kind: 'verified-ghost' })
    }
  }
  const token = googleToken(owner)
  expect((await accountDeletionHandler(request(token, { confirm: true }, origin), context)).status).toBe(202)
  now += DELETION_GRACE_MS
  await timer()
  const savedCheckpoint = marker()?.checkpoint
  expect(savedCheckpoint).toEqual(expect.objectContaining({ recordBoard: expect.any(String) }))
  const board = (savedCheckpoint as { recordBoard: string }).recordBoard
  expect(rows.records.has(`${board}:${recordId}`)).toBe(true)
  // Leave one version so the next batch removes it and the pointer, then fail
  // the job write. The other board keeps the same record ID in its partition.
  const versions = [...rows.ghosts.entries()].filter(([, row]) => row.ghostId === ghostPartition(board))
  expect(versions.length).toBeGreaterThan(1)
  for (const [key] of versions.slice(1)) rows.ghosts.delete(key)
  lostReplace.add(`${owner}:${deletionJobId}`)
  now += timerInterval
  await timer()
  expect(rows.records.has(`${board}:${recordId}`)).toBe(false)
  expect(marker()?.checkpoint).toEqual(savedCheckpoint)
  expect(marker()?.failures).toBe(1)
  expect((await personalSyncHandler(request(token, {}), context)).status).toBe(410)
  // A retained board checkpoint scopes cleanup even when the pointer read
  // returns no resource.
  seed('ghosts', { id: digest('late-version'), ghostId: ghostPartition(board), kind: 'verified-ghost' })
  for (let i = 0; i < 10 && marker()?.releaseAfter === null; i++) {
    now += timerInterval
    await timer()
  }
  expect(marker()?.releaseAfter).toBe(now + DELETION_FENCE_MS)
  expect(marker()?.checkpoint).toBeUndefined()
  expect(rows.records.size).toBe(2)
  expect(rows.ghosts.size).toBe(2)
  expect([...rows.records.values()].every(row => row.userId === other)).toBe(true)
  for (const rankedBoard of boards) expect(rows.ghosts.has(`${ghostPartition(rankedBoard, otherRecordId)}:${digest('retained')}`)).toBe(true)
})

it('exposes bounded refresh timings to allowed origins without changing rotation semantics', async () => {
  setup()
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  const device = await issueSession(sessionStore(getConfig()), owner)
  const id = device.refreshToken.split('.')[1]
  const nextRefreshToken = `tf1r.${id}.${randomBytes(32).toString('base64url')}`
  const nextAccessToken = `tf1a.${id}.${randomBytes(32).toString('base64url')}`
  const body = { refreshToken: device.refreshToken, nextRefreshToken, nextAccessToken }
  const result = await deviceSessionHandler('refresh')(request(undefined, body, origin), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId: owner, accountKind: 'registered' })
  const headers = new Headers(result.headers)
  expect(headers.get('Access-Control-Expose-Headers')).toBe('Server-Timing')
  expect(headers.get('Access-Control-Allow-Origin')).toBe(origin)
  const timing = headers.get('Server-Timing') ?? ''
  for (const metric of ['session-read', 'deletion-check', 'session-replace', 'refresh-total']) {
    expect(timing).toMatch(new RegExp(`${metric};dur=\\d+`))
  }
  expect(timing).not.toContain(id)
  expect(timing).not.toContain(nextRefreshToken)
  const replay = await deviceSessionHandler('refresh')(request(undefined, body, origin), context)
  expect(replay.status).toBe(200)
  expect(replay.jsonBody).toEqual(result.jsonBody)
  expect(new Headers(replay.headers).get('Server-Timing')).not.toContain('session-replace')
})


it('retires an admitted official Cup before deleting owner proofs and ghosts', async () => {
  const { rows, seed, timer, marker, return404ForMissingPointReads } = setup()
  return404ForMissingPointReads()
  vi.mocked(context.error).mockClear()
  const week = WEEKLY_CUP_START + 14
  const courseId = `official-event-${digest('deletion course')}`
  const content = JSON.stringify({ id: courseId, origin: 'seeded', lighting: 'day', routeKind: 'circuit' })
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: [courseId],
    roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }] as const }
  const revision = cupSnapshotRevision(snapshot)
  const receivedAt = snapshot.endsAt - 1000
  const version = digest('physics')
  const attempt = createCupAttempt({ userId: owner, courses: [{ trackId: courseId, content, contentDigest: digest(content) }],
    now: receivedAt - 5000, physicsVersion: version,
    configuration: { schemaVersion: 1, source: 'published', snapshot, revision } })
  const auth = cupRoundAuthorization(attempt, { userId: owner, roundIndex: 0, activeWeek: week,
    activeRevision: revision, physicsVersion: version, now: attempt.issuedAt })
  const session: RaceProofSession = { userId: owner, sessionId: '11111111-1111-4111-8111-111111111111',
    trackId: auth.trackId, revision: auth.revision, physicsVersion: version,
    issuedAt: attempt.issuedAt, expiresAt: attempt.issuedAt + 900_000, setup: { ...auth.race, seed: 1 } }
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[60, 0, 1, 0, 0]] })
  const proof = newCupProofAdmission({ attempt, session, raw, receivedAt })
  const ordered = bindOrderedCupProof(issueOrderedCupSession(newOrderedCupAttempt(attempt), session, session.issuedAt), proof)
  const state = reserveCupProofWriter(newCupLifecycle(week), cupProofWriterToken(proof), cupProofReservation(proof),
    { week, revision, endsAt: snapshot.endsAt }, receivedAt)
  if (!state) throw new Error('Fixture proof admission failed.')
  seed('inbox', { ...historicalCupManifest(week), snapshot, revision, admission: 'locked' })
  seed('inbox', { id: 'lifecycle-v1', userId: cupWeekPartition(week), kind: 'weekly-cup-lifecycle', schemaVersion: 1, ttl: -1, state })
  seed('players', { ...ordered })
  seed('players', { ...proof })
  seed('players', { id: digest('old ghost'), kind: 'official-cup-round-ghost', userId: owner })
  seed('players', { id: digest('unrelated ghost'), kind: 'official-cup-round-ghost', userId: other })
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  expect((await accountDeletionHandler(request(googleToken(owner), { confirm: true }, origin), context)).status).toBe(202)
  now = Math.max(now + DELETION_GRACE_MS, snapshot.endsAt + 1000)
  await timer()
  await advanceDeletionUntil(timer, () => { now += timerInterval }, () => marker()?.releaseAfter != null, 10)
  expect(context.error).not.toHaveBeenCalled()
  expect(marker()?.releaseAfter).not.toBeNull()
  expect(marker()?.failures).toBe(0)
  expect((await readCupLifecycle(getConfig(), week, 'current'))?.state.writers).toEqual([])
  const score = verifiedCupScoreAddress(owner, week)
  expect(rows.records.get(`${score.leaderboardId}:${score.id}`)).toMatchObject({ kind: 'official-cup-retired' })
  expect([...rows.players.values()].filter(row => row.userId === owner).map(row => row.id)).toEqual([deletionJobId])
  expect(rows.players.has(`${other}:${digest('unrelated ghost')}`)).toBe(true)
})


it('invalidates the originating progress ETag in the same transaction as the deletion marker', async () => {
  const { rows, seed, marker } = setup()
  seed('players', { id: 'progress', userId: owner, revision: 1 })
  const oldEtag = rows.players.get(`${owner}:progress`)?._etag
  const token = googleToken(owner)
  expect((await accountDeletionHandler(request(token, { confirm: true }, origin), context)).status).toBe(202)
  expect(marker()).toBeDefined()
  const progress = rows.players.get(`${owner}:progress`)
  expect(progress?._etag).not.toBe(oldEtag)
  expect(progress?.revision).toBe(1)
  expect(progress?.accountDeletionRequestedAt).toEqual(expect.any(Number))
  expect((await accountDeletionHandler(request(token, { confirm: true }, origin), context)).status).toBe(202)
  expect(rows.players.get(`${owner}:progress`)?._etag).toBe(progress?._etag)
})


it('preserves the purging guest tombstone across repeated coordinated sweeps', async () => {
  const { rows, seed } = setup()
  const guest = `guest_${'a'.repeat(32)}`
  const registered = `guest_${'b'.repeat(32)}`
  seed('players', { id: 'guest-identity', userId: guest, kind: 'guest', state: 'purging' })
  seed('players', { id: deletionJobId, userId: guest, kind: 'guest-account-deletion-job' })
  seed('players', { id: 'progress', userId: guest })
  seed('players', { id: 'guest-identity', userId: registered, kind: 'registered', state: 'active' })
  seed('players', { id: 'progress', userId: registered })
  const config = getConfig()
  for (let sweep = 0; sweep < 2; sweep++) {
    let checkpoint: Awaited<ReturnType<typeof purgeAccountData>> = { stage: 0 }
    for (let attempt = 0; checkpoint && attempt < 100; attempt++) checkpoint = await purgeAccountData(config, guest, checkpoint, true)
    expect(checkpoint).toBeUndefined()
    expect(rows.players.get(`${guest}:guest-identity`)).toMatchObject({ kind: 'guest', state: 'purging' })
    expect(rows.players.get(`${guest}:${deletionJobId}`)).toBeDefined()
    expect(rows.players.get(`${guest}:progress`)).toBeUndefined()
    expect(rows.players.get(`${registered}:progress`)).toBeDefined()
    expect(rows.players.get(`${registered}:guest-identity`)).toMatchObject({ kind: 'registered' })
  }
  await expect(purgeAccountData(config, guest)).rejects.toThrow('Invalid account owner')
  await expect(purgeAccountData(config, registered, { stage: 0 }, true)).rejects.toThrow('identity fence')
})

it.each([owner, `guest_${'a'.repeat(32)}`])('erases only archived owner %s while keeping the active Google binding', async displaced => {
  const { rows, seed, marker } = setup()
  const selected = `guest_${'c'.repeat(32)}`
  const archivedAt = Date.now()
  seed('players', scheduledAccountArchive(displaced, owner, selected, archivedAt))
  seed('players', { id: 'google-identity', userId: owner, playerId: selected, state: 'bound' })
  if (displaced.startsWith('guest_')) seed('players', { id: 'guest-identity', userId: displaced,
    kind: 'registered', state: 'archived', linkSubject: owner, lastActiveAt: archivedAt })
  seed('players', { id: 'guest-identity', userId: selected, kind: 'registered', state: 'active', linkSubject: owner, lastActiveAt: archivedAt })
  for (const userId of [displaced, selected, other]) seed('players', { id: 'progress', userId })
  const config = getConfig()
  const oldSession = await issueSession(sessionStore(config), displaced, archivedAt)
  const selectedSession = await issueSession(sessionStore(config), selected, archivedAt)
  const binding = rows.players.get(`${owner}:google-identity`)
  const job = () => marker(displaced) as StoredAccountArchive
  await processAccountArchive(config, job(), archivedAt)
  const due = archivedAt + ARCHIVE_RETENTION_MS
  expect(job()).toMatchObject({ state: 'retained', purgeAfter: due })
  await expect(processAccountArchive(config, job(), due - 1)).rejects.toThrow('premature')
  expect(rows.players.get(`${displaced}:progress`)).toBeDefined()
  for (let attempt = 0; job().state !== 'purged' && attempt < 100; attempt++) {
    await processAccountArchive(config, job(), job().nextAttempt ?? due)
  }
  expect(job()).toMatchObject({ state: 'purged', ttl: -1 })
  expect(job().subject).toBeUndefined()
  expect(rows.players.get(`${displaced}:progress`)).toBeUndefined()
  expect(rows.players.get(`${selected}:progress`)).toBeDefined()
  expect(rows.players.get(`${other}:progress`)).toBeDefined()
  expect(rows.players.get(`${owner}:google-identity`)).toEqual(binding)
  expect(rows.players.get(`${selected}:guest-identity`)).toMatchObject({ state: 'active', linkSubject: owner })
  if (displaced.startsWith('guest_')) {
    const tombstone = rows.players.get(`${displaced}:guest-identity`)
    expect(tombstone).toMatchObject({ kind: 'registered', state: 'archived', ttl: -1 })
    expect(tombstone?.linkSubject).toBeUndefined()
  }
  const sessionId = (token: string) => token.split('.')[1]
  expect(rows.sessions.get(`${sessionId(oldSession.accessToken)}:${sessionId(oldSession.accessToken)}`)).toBeUndefined()
  expect(rows.sessions.get(`${sessionId(selectedSession.accessToken)}:${sessionId(selectedSession.accessToken)}`)).toBeDefined()
})

it('refresh returns the durable guest classification and denies a purging identity', async () => {
  const { seed } = setup()
  const userId = `guest_${'b'.repeat(32)}`
  const identity = { id: 'guest-identity', userId, kind: 'guest', state: 'active', lastActiveAt: Date.now() }
  seed('players', identity)
  const device = await issueSession(sessionStore(getConfig()), userId, Date.now(), 'guest')
  const id = device.refreshToken.split('.')[1]
  const body = { refreshToken: device.refreshToken, nextRefreshToken: `tf1r.${id}.${randomBytes(32).toString('base64url')}`,
    nextAccessToken: `tf1a.${id}.${randomBytes(32).toString('base64url')}` }
  const result = await deviceSessionHandler('refresh')(request(undefined, body), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId, accountKind: 'guest' })
  seed('players', { ...identity, kind: 'registered', linkSubject: '123' })
  expect((await deviceSessionHandler('refresh')(request(undefined, body), context)).status).toBe(401)
  seed('players', { ...identity, state: 'purging' })
  expect((await deviceSessionHandler('refresh')(request(undefined, body), context)).status).toBe(401)
})


it('accepts explicit guest deletion with a durable guest tombstone', async () => {
  const { seed, marker, rows } = setup()
  const userId = `guest_${'a'.repeat(32)}`
  seed('players', { id: 'guest-identity', userId, kind: 'guest', state: 'active', lastActiveAt: Date.now() })
  const device = await issueSession(sessionStore(getConfig()), userId, Date.now(), 'guest')
  const result = await accountDeletionHandler(request(device.accessToken, { confirm: true }), context)
  expect(result.status).toBe(202)
  expect(marker(userId)).toMatchObject({ kind: 'guest-account-deletion-job' })
  expect(rows.players.get(`${userId}:guest-identity`)).toMatchObject({ kind: 'guest', state: 'purging' })
})


it('accepts explicit deletion of a linked registered owner without touching numeric accounts', async () => {
  const { seed, marker, rows } = setup()
  const userId = `guest_${'b'.repeat(32)}`
  seed('players', { id: 'guest-identity', userId, kind: 'registered', state: 'active', linkSubject: '333', lastActiveAt: Date.now() })
  seed('players', { id: 'google-identity', userId: '333', playerId: userId, state: 'bound' })
  seed('players', { id: 'progress', userId: owner })
  const device = await issueSession(sessionStore(getConfig()), userId)
  const result = await accountDeletionHandler(request(device.accessToken, { confirm: true }), context)
  expect(result.status).toBe(202)
  expect(marker(userId)).toMatchObject({ accountKind: 'registered', linkSubject: '333' })
  expect(rows.players.get(`${userId}:guest-identity`)).toMatchObject({ kind: 'registered', state: 'purging' })
  expect(rows.players.get(`${owner}:progress`)).toBeDefined()
})
