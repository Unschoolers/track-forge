import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { HttpRequest, InvocationContext, Timer } from '@azure/functions'
import { OAuth2Client } from 'google-auth-library'
import { afterEach, expect, it, vi } from 'vitest'
import { accountDeletionHandler, processAccountDeletions } from './accountDeletionRoutes.js'
import { accountDeletionEnabled } from './accountDeletionStore.js'
import { DELETION_FENCE_MS, DELETION_GRACE_MS, deletionJobId } from './accountDeletionContract.js'
import { cosmosContainer } from './cloudCosmos.js'
import { getConfig } from './config.js'
import { issueSession, sessionStore } from './deviceSessions.js'
import { deviceSessionHandler } from './deviceSessionRoutes.js'
import { personalSyncHandler } from './personalSync.js'
import { digest } from './trackBackup.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn(), timer: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })
const clientId = '123-example.apps.googleusercontent.com'
const origin = 'https://game.example'
const owner = '111'
const other = '222'
const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const context = { error: vi.fn() } as unknown as InvocationContext

function googleToken(sub: string) {
  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const token = encode({ alg: 'RS256', kid: 'key' }) + '.' + encode({
    aud: clientId, iss: 'https://accounts.google.com', sub, iat: now, exp: now + 3600,
  })
  return token + '.' + sign('RSA-SHA256', Buffer.from(token), key.privateKey).toString('base64url')
}

function request(token: string | undefined, body: unknown, urlOrigin?: string, method = 'POST') {
  return {
    method, headers: new Headers({ ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(urlOrigin ? { Origin: urlOrigin } : {}) }),
    query: new URLSearchParams({ kind: 'track' }), text: async () => JSON.stringify(body),
  } as unknown as HttpRequest
}

type Item = Record<string, unknown> & { id: string; _etag?: string }
const fields = { players: 'userId', tracks: 'trackId', records: 'leaderboardId', ghosts: 'ghostId', sessions: 'id' } as const
type Name = keyof typeof fields

function setup() {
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
  const rows = { players: new Map(), tracks: new Map(), records: new Map(), ghosts: new Map(), sessions: new Map() } as Record<Name, Map<string, Item>>
  let revision = 0
  const mapKey = (partition: unknown, id: string) => partition + ':' + id
  const seed = (name: Name, row: Item) => {
    rows[name].set(mapKey(row[fields[name]], row.id), { ...row, _etag: String(++revision) })
  }
  const failDelete = new Set<string>()
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({
    read: async () => ({ resource: { id: name } }),
    items: {
      create: async (row: Item) => {
        if (rows[name].has(mapKey(row[fields[name]], row.id))) throw { statusCode: 409 }
        seed(name, row)
      },
      query: (spec: { query: string; parameters: { name: string; value: unknown }[] }, options: { partitionKey?: string }) => ({
        fetchAll: async () => {
          const params = Object.fromEntries(spec.parameters.map(p => [p.name, p.value]))
          let items = [...rows[name].values()].filter(row => !options.partitionKey || row[fields[name]] === options.partitionKey)
          if (spec.query.includes('c.nextAttempt')) items = items.filter(row => row.kind === params['@kind'] && Number(row.nextAttempt) <= Number(params['@now']))
            .sort((a, b) => Number(a.nextAttempt) - Number(b.nextAttempt)).slice(0, 4)
          else if (spec.query.includes('NOT IS_DEFINED')) items = items.filter(row => row.kind === params['@kind'] && (row.userId === undefined || row.userId === params['@user']))
          else if (params['@registry']) items = items.filter(row => row.userId === params['@registry'] && row.owner === params['@user'])
          else if (params['@id']) items = items.filter(row => row.ghostId === params['@id'] && row.kind === params['@kind'])
          else items = items.filter(row => row.userId === params['@user'])
          return { resources: structuredClone(items) }
        },
      }),
    },
    item: (id: string, partition: string) => ({
      read: async () => ({ resource: rows[name].get(mapKey(partition, id)) }),
      replace: async (row: Item, options: { accessCondition: { condition: string } }) => {
        if (rows[name].get(mapKey(partition, id))?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
        seed(name, row)
      },
      delete: async (options: { accessCondition: { condition: string } }) => {
        const address = mapKey(partition, id)
        if (failDelete.has(address)) throw { statusCode: 412 }
        if (rows[name].get(address)?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
        rows[name].delete(address)
      },
    }),
  }) as unknown as ReturnType<typeof cosmosContainer>)
  const timer = (_event = {} as Timer) => processAccountDeletions(_event, context)
  const marker = (sub = owner) => rows.players.get(mapKey(sub, deletionJobId))
  return { rows, seed, timer, marker, failDelete }
}

it('accepts deletion from the public site, blocks sync and refresh, and removes only the requesting owner', async () => {
  const { rows, seed, timer, marker } = setup()
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const config = getConfig()
  const device = await issueSession(sessionStore(config), owner, now)
  const secondDevice = await issueSession(sessionStore(config), other, now)
  const syncKey = (sub: string) => digest(JSON.stringify(['personal-sync', sub]))
  const board = digest('cup')
  const rankedBoard = digest('ranked')
  for (const sub of [owner, other]) {
    seed('players', { id: 'progress', userId: sub })
    seed('players', { id: 'owner:' + digest(sub), userId: 'player-name-registry-v1', kind: 'player-name-owner', owner: sub })
    seed('players', { id: 'name:' + digest(sub), userId: 'player-name-registry-v1', kind: 'player-name-reservation', owner: sub })
    seed('tracks', { id: digest('track'), trackId: syncKey(sub), userId: sub, kind: 'personal-sync' })
    if (sub === owner) seed('tracks', { id: 'published', trackId: digest(JSON.stringify(['public-track-v1', sub, 'local-track'])),
      userId: sub, localTrackId: 'local-track', kind: 'public-track' })
    seed('records', { id: digest('score'), leaderboardId: syncKey(sub), userId: sub, kind: 'personal-sync' })
    seed('ghosts', { id: digest('ghost'), ghostId: syncKey(sub), userId: sub, kind: 'personal-sync' })
    seed('records', { id: digest(JSON.stringify(['casual-cup-best', board, sub])), leaderboardId: board, kind: 'casual-cup-best' })
    const ranked = digest(JSON.stringify(['player', sub]))
    seed('records', { id: ranked, leaderboardId: rankedBoard, userId: sub, kind: 'verified-best' })
    seed('ghosts', { id: digest('v1'), ghostId: digest(JSON.stringify([rankedBoard, ranked])), kind: 'verified-ghost' })
    seed('ghosts', { id: digest('v2'), ghostId: digest(JSON.stringify([rankedBoard, ranked])), kind: 'verified-ghost' })
  }
  seed('records', { id: 'cup-podium-final-v1', leaderboardId: board, kind: 'cup-podium-final' })
  const legacyToken = googleToken(owner)
  expect((await accountDeletionHandler(request(undefined, {}, undefined, 'GET'), context)).status).toBe(200)
  expect((await accountDeletionHandler(request(undefined, { confirm: true }, origin), context)).status).toBe(401)
  expect((await accountDeletionHandler(request(legacyToken, { confirm: true, userId: other }, origin), context)).status).toBe(400)
  expect((await accountDeletionHandler(request(legacyToken, { confirm: true }, 'https://unknown.example'), context)).status).toBe(403)
  const pending = await accountDeletionHandler(request(legacyToken, { confirm: true }, origin), context)
  expect(pending.status).toBe(202)
  expect(marker()?.userId).toBe(owner)
  const id = device.refreshToken.split('.')[1]
  const secret = () => randomBytes(32).toString('base64url')
  const refresh = { refreshToken: device.refreshToken, nextRefreshToken: 'tf1r.' + id + '.' + secret(), nextAccessToken: 'tf1a.' + id + '.' + secret() }
  const [oldClient, sessionClient, renewal, issueAgain, repeat] = await Promise.all([
    personalSyncHandler(request(legacyToken, {}), context),
    personalSyncHandler(request(device.accessToken, {}), context),
    deviceSessionHandler('refresh')(request(undefined, refresh), context),
    deviceSessionHandler('exchange')(request(legacyToken, {}), context),
    accountDeletionHandler(request(device.accessToken, { confirm: true }), context),
  ])
  expect([oldClient.status, sessionClient.status, renewal.status, issueAgain.status, repeat.status]).toEqual([410, 410, 410, 410, 202])
  await timer()
  expect(rows.players.get(owner + ':progress')).toBeDefined()
  now += DELETION_GRACE_MS + 1
  await timer()
  expect(rows.players.get(owner + ':progress')).toBeUndefined()
  expect(rows.players.get(other + ':progress')).toBeDefined()
  expect(rows.records.get(board + ':cup-podium-final-v1')).toBeDefined()
  expect(rows.records.size).toBe(4)
  expect(rows.ghosts.size).toBe(3)
  expect(rows.tracks.size).toBe(1)
  expect([...rows.tracks.values()].some(row => row.kind === 'public-track' && row.userId === owner)).toBe(false)
  expect(rows.sessions.size).toBe(1)
  expect((await personalSyncHandler(request(legacyToken, {}), context)).status).toBe(410)
  expect((await personalSyncHandler(request(device.accessToken, {}), context)).status).toBe(401)
  expect((await personalSyncHandler(request(secondDevice.accessToken, {}), context)).status).not.toBe(410)

  // Represent any late-admitted write and ensure it cannot survive the release sweep.
  seed('players', { id: 'late-write', userId: owner })
  now += DELETION_FENCE_MS + 1
  await timer()
  expect(rows.players.get(owner + ':late-write')).toBeUndefined()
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
  failDelete.add(owner + ':progress')
  now += DELETION_GRACE_MS
  await timer()
  expect(marker()?.failures).toBe(1)
  expect(marker()?.nextAttempt).toBe(now + 5 * 60_000)
  expect(marker(other)?.releaseAfter).toBe(now + DELETION_FENCE_MS)
  expect(rows.players.get(other + ':progress')).toBeUndefined()
  expect(rows.players.get(owner + ':progress')).toBeDefined()
  expect(accountDeletionEnabled()).toBe(true)
})
