import { REMIX_TRACK } from '../../../../src/domain/progression/seasonMedia.js'
import { requirePublishedBackground } from '../../src/admin/cardBackgrounds.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { randomUUID } from 'node:crypto'
import { backgroundDefinitionForReward, seasonBackgroundDefinition, type SeasonBackgroundDefinition } from '../../../../src/domain/progression/seasonBackground.js'
import { newSeason, winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { seasonMediaHandler, adminSeasonsHandler } from '../../src/admin/seasons/routes.js'
import { changeSeason } from '../../src/admin/seasons/store.js'
import { activeSeasonBackgroundReward } from '../../src/admin/seasons/backgroundReward.js'
import { listSeasons, publishedSeasons, seasonAt } from '../../src/admin/seasons/registry.js'
import { requireSeasonCalendar } from '../../src/admin/seasons/calendar.js'
import { withCupScheduleLock } from '../../src/cups/cupScheduleLock.js'
import { HttpError } from '../../src/http/http.js'

type Row = { id: string; userId: string; kind: string; ttl: number; records: unknown[]; audit: unknown[]; backgroundRewards?: SeasonBackgroundDefinition[]; _etag?: string }
const db = vi.hoisted(() => ({ row: undefined as Row | undefined, race: false, reads: 0, writes: 0 }))
vi.mock('../../src/admin/cardBackgrounds.js', () => ({ requirePublishedBackground: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({
  ADMIN_ORIGIN: 'https://unschoolers.github.io',
  authorizeModerator: vi.fn(), configuredAdminOwner: () => ({ subject: '123', audience: 'test' }),
}))
vi.mock('../../src/admin/seasons/calendar.js', () => ({ requireSeasonCalendar: vi.fn() }))
vi.mock('../../src/admin/seasons/windows.js', () => ({ seasonWindows: vi.fn().mockResolvedValue([]) }))
vi.mock('../../src/cups/cupScheduleLock.js', () => ({ withCupScheduleLock: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  readCurrentPartitionItem: (container: { item: (id: string, partition: string) => { read: () => Promise<unknown> } },
    _field: string, partition: string, id: string) => container.item(id, partition).read(),
}))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: (_config: unknown, name: string) => {
  if (name !== 'inbox') throw new Error('Unexpected container')
  return {
    item: (id: string, partition: string) => ({
      read: async () => {
        db.reads++
        if (id !== 'registry' || partition !== 'admin-season-registry-v1') throw new Error('Unexpected address')
        if (!db.row) throw { code: 404 }
        return { resource: structuredClone(db.row) }
      },
      replace: async (row: Row, options: { accessCondition: { type: string; condition: string } }) => {
        db.writes++
        if (db.race || options.accessCondition.type !== 'IfMatch' || db.row?._etag !== options.accessCondition.condition) throw { code: 412 }
        db.row = { ...structuredClone(row), _etag: String(db.writes) }
      },
    }),
    items: { create: async (row: Row) => {
      db.writes++
      if (db.race || db.row) throw { code: 409 }
      db.row = { ...structuredClone(row), _etag: String(db.writes) }
    } },
  }
} }))

const config = { cosmosEndpoint: '', databaseId: '', googleClientId: '' }
const now = winterSeason.endsAt - 1000
const week = 20843
const start = winterSeason.endsAt + 604800000
function ready(): SeasonDefinition {
  const initial = newSeason(randomUUID())
  return { ...initial, title: 'Spring', startsAt: start, endsAt: start + 3 * 604800000,
    weeks: [week + 7, week + 14, week + 21], advanced: false, welcome: { kind: 'reaction', id: 'happy-santa' },
    free: initial.free.map(() => ({ kind: 'spin' })) }
}
function change(action: 'save' | 'publish' | 'cancel', definition: SeasonDefinition, operationId = randomUUID()) {
  return changeSeason(config, { action, definition, operationId }, '123')
}
function request(method: string, body: unknown = {}, origin = ADMIN_ORIGIN): HttpRequest {
  return { method, headers: new Headers({ origin }), text: async () => JSON.stringify(body) } as HttpRequest
}
const context = { error: vi.fn() } as unknown as InvocationContext
beforeEach(() => {
  db.row = undefined; db.race = false; db.reads = 0; db.writes = 0
  vi.mocked(withCupScheduleLock).mockImplementation((_config, _operation, work) => work(vi.fn(), { setTail: vi.fn() }))
  vi.useFakeTimers(); vi.setSystemTime(now)
})
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

it('keeps incomplete drafts private and activates published seasons at exact server boundaries', async () => {
  const draft = await change('save', newSeason(randomUUID()))
  expect(draft.definition.revision).toBe(1)
  expect(await listSeasons(config)).toEqual([draft])
  expect(await publishedSeasons(config)).toEqual([])
  const saved = await change('save', ready())
  const published = await change('publish', saved.definition)
  expect(published.state).toBe('published')
  expect(published.definition.revision).toBe(2)
  expect(requireSeasonCalendar).toHaveBeenCalledOnce()
  const reads = db.reads
  expect(await seasonAt(config, now)).toBeUndefined()
  expect(db.reads).toBe(reads)
  expect(await seasonAt(config, start - 1)).toBeUndefined()
  const publicDefinition = { ...published.definition, founder: Array(20).fill(null) }
  expect(await seasonAt(config, start)).toEqual(publicDefinition)
  expect(await seasonAt(config, start + 3 * 604800000)).toBeUndefined()
  expect(await publishedSeasons(config)).toEqual([publicDefinition])
})

it('requires exact saved revisions, validates overlap, and prevents editing published definitions', async () => {
  const saved = await change('save', ready())
  await expect(change('publish', { ...saved.definition, title: 'Changed' })).rejects.toMatchObject({ status: 409 })
  const published = await change('publish', saved.definition)
  await expect(change('save', published.definition)).rejects.toMatchObject({ status: 409 })
  const overlap = await change('save', ready())
  await expect(change('publish', overlap.definition)).rejects.toMatchObject({ status: 400 })
  await expect(change('cancel', { ...published.definition, revision: 1 })).rejects.toMatchObject({ status: 409 })
  vi.setSystemTime(start)
  await expect(change('cancel', published.definition)).rejects.toMatchObject({ status: 409 })
})

it('cancels a future release and does not expose it to players', async () => {
  const saved = await change('save', ready())
  const published = await change('publish', saved.definition)
  const cancelled = await change('cancel', published.definition)
  expect(cancelled.state).toBe('cancelled')
  expect(cancelled.definition.revision).toBe(3)
  expect(await publishedSeasons(config)).toEqual([])
  expect(await seasonAt(config, start)).toBeUndefined()
})

it('replays the same operation once and rejects reuse with different content', async () => {
  const definition = ready()
  const operation = randomUUID()
  const saved = await change('save', definition, operation)
  expect(await change('save', definition, operation)).toEqual(saved)
  expect(db.writes).toBe(1)
  await expect(change('save', { ...definition, title: 'Other' }, operation)).rejects.toMatchObject({ status: 409 })
  await change('save', saved.definition)
  await expect(change('save', definition, operation)).rejects.toMatchObject({ status: 409 })
})

it('fails closed on calendar errors and conditional write conflicts', async () => {
  const saved = await change('save', ready())
  vi.mocked(requireSeasonCalendar).mockRejectedValueOnce(new HttpError(400, 'Calendar changed.'))
  await expect(change('publish', saved.definition)).rejects.toMatchObject({ status: 400 })
  db.race = true
  await expect(change('publish', saved.definition)).rejects.toMatchObject({ status: 409 })
  expect(await publishedSeasons(config)).toEqual([])
  expect(await listSeasons(config)).toEqual([saved])
})

it('leaves the saved draft private when a Cup schedule edit holds the lock', async () => {
  const saved = await change('save', ready())
  vi.mocked(withCupScheduleLock).mockRejectedValueOnce(new HttpError(409, 'Cup schedule is busy.'))
  await expect(change('publish', saved.definition)).rejects.toMatchObject({ status: 409 })
  expect(withCupScheduleLock).toHaveBeenCalledWith(config, { action: 'season-publish', week: saved.definition.weeks[0] }, expect.any(Function))
  expect(requireSeasonCalendar).not.toHaveBeenCalled()
  expect(await listSeasons(config)).toEqual([saved])
  expect(await publishedSeasons(config)).toEqual([])
})

it('protects the owner route and rejects malformed and reserved commands', async () => {
  expect((await adminSeasonsHandler(request('POST', {}, 'https://evil.example'), context)).status).toBe(403)
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Forbidden'))
  expect((await adminSeasonsHandler(request('POST'), context)).status).toBe(403)
  expect(db.reads).toBe(0)
  expect((await adminSeasonsHandler(request('OPTIONS'), context)).status).toBe(204)
  for (const payload of [
    {}, { action: 'save', definition: winterSeason, operationId: randomUUID() },
    { action: 'save', definition: ready(), operationId: 'invalid' },
    { action: 'save', definition: ready(), operationId: randomUUID(), extra: true },
  ]) expect((await adminSeasonsHandler(request('POST', payload), context)).status).toBe(400)
  expect(db.writes).toBe(0)
})

it('rejects incomplete releases and malformed stored records', async () => {
  const draft = await change('save', newSeason(randomUUID()))
  await expect(change('publish', draft.definition)).rejects.toMatchObject({ status: 409 })
  if (!db.row) throw new Error('Missing registry')
  db.row.records = [{ state: 'published', definition: {} }]
  await expect(publishedSeasons(config)).rejects.toThrow('Invalid season registry.')
})

it('preserves disabled lanes for the owner and removes them from player definitions', async () => {
  const definition = ready()
  const saved = await change('save', { ...definition, founder: definition.founder.map(() => ({ kind: 'sleigh' })) })
  const published = await change('publish', saved.definition)
  expect(published.definition.founder[0]).toEqual({ kind: 'sleigh' })
  expect((await listSeasons(config))[0]?.definition.founder[0]).toEqual({ kind: 'sleigh' })
  expect((await seasonAt(config, start))?.founder).toEqual(Array(20).fill(null))
})

it('freezes releases before the opening boundary and evaluates cached dates against each server time', async () => {
  const saved = await change('save', ready())
  const another = await change('save', ready())
  const release = await change('publish', saved.definition)
  vi.setSystemTime(start - 300000)
  await expect(change('cancel', release.definition)).rejects.toThrow('five minutes')
  await expect(change('publish', another.definition)).rejects.toThrow('five minutes')
  vi.setSystemTime(start - 1)
  expect(await seasonAt(config, Date.now())).toBeUndefined()
  const reads = db.reads
  vi.setSystemTime(start)
  expect((await seasonAt(config, Date.now()))?.id).toBe(release.definition.id)
  expect(db.reads).toBe(reads)
})

const poster = { id: 'night', revision: 'a'.repeat(64) }
const music = { action: 'music', id: winterSeason.id, track: REMIX_TRACK, expectedTrack: null }
const artwork = { action: 'poster', id: winterSeason.id, poster, expectedPoster: null }
function edit(body: unknown) { return adminSeasonsHandler(request('POST', body), context) }
async function publicMedia() {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', ADMIN_ORIGIN)
  try {
    return (await seasonMediaHandler(request('GET'), context)).jsonBody
  } finally { vi.unstubAllEnvs() }
}

it('changes and clears live Winter media independently without publishing a Winter definition', async () => {
  expect((await edit(music)).jsonBody).toEqual({ id: winterSeason.id, track: REMIX_TRACK })
  expect((await edit(artwork)).status).toBe(200)
  expect(requirePublishedBackground).toHaveBeenCalledWith(poster)
  expect(await publicMedia()).toEqual({ id: winterSeason.id, track: REMIX_TRACK, poster, validForMs: 1000 })
  expect((await adminSeasonsHandler(request('GET'), context)).jsonBody).toEqual({
    items: [], windows: [], music: [{ id: winterSeason.id, track: REMIX_TRACK }], posters: [{ id: winterSeason.id, poster }],
  })
  expect((await edit({ ...music, track: null, expectedTrack: REMIX_TRACK })).status).toBe(200)
  expect(await publicMedia()).toMatchObject({ track: null, poster })
  expect((await edit({ ...artwork, poster: null, expectedPoster: poster })).status).toBe(200)
  expect(await publicMedia()).toMatchObject({ track: null, poster: null })
})

it('keeps draft media private, retains it across publishing and switches at exact season boundaries', async () => {
  const draft = await change('save', ready())
  const { id, endsAt } = draft.definition
  expect((await edit({ ...music, id })).status).toBe(200)
  expect(await publicMedia()).toMatchObject({ id: winterSeason.id, track: null })
  const release = await change('publish', draft.definition)
  expect((await edit({ ...artwork, id })).status).toBe(200)
  vi.setSystemTime(start - 1)
  expect(await publicMedia()).toEqual({ id: null, track: null, poster: null, validForMs: 1 })
  vi.setSystemTime(start)
  expect(await publicMedia()).toEqual({ id, track: REMIX_TRACK, poster, validForMs: 60000 })
  expect((await edit({ ...music, id, track: null, expectedTrack: REMIX_TRACK })).status).toBe(200)
  expect(await listSeasons(config)).toEqual([release])
  vi.setSystemTime(endsAt)
  expect(await publicMedia()).toMatchObject({ id: null, track: null, poster: null })
  expect((await edit({ ...music, id })).status).toBe(409)
})

it('rejects unregistered music, unpublished artwork, stale edits and concurrent writes', async () => {
  expect((await edit({ ...music, track: 'https://example.org' })).status).toBe(400)
  expect((await edit({ ...artwork, poster: 'bad' })).status).toBe(400)
  expect((await edit({ ...music, id: randomUUID() })).status).toBe(409)
  vi.mocked(requirePublishedBackground).mockRejectedValueOnce(new HttpError(404, 'Unknown image'))
  expect((await edit(artwork)).status).toBe(404)
  expect(db.writes).toBe(0)
  expect((await edit(artwork)).status).toBe(200)
  expect((await edit({ ...artwork, poster: { ...poster, id: 'new' } })).status).toBe(409)
  db.race = true
  expect((await edit(music)).status).toBe(409)
  expect(await publicMedia()).toMatchObject({ track: null, poster })
})

it('pins the actual welcome home scene, independent of subsequent poster edits', async () => {
  expect((await edit(artwork)).status).toBe(200)
  const pinned = seasonBackgroundDefinition(winterSeason)
  expect(await activeSeasonBackgroundReward(config, winterSeason.startsAt - 1)).toBeUndefined()
  expect(await activeSeasonBackgroundReward(config, now)).toEqual(pinned)
  const writes = db.writes
  expect(await activeSeasonBackgroundReward(config, now)).toEqual(pinned)
  expect(db.writes).toBe(writes)
  expect((await edit({ ...artwork, poster: null, expectedPoster: poster })).status).toBe(200)
  await change('save', ready())
  expect(await activeSeasonBackgroundReward(config, now)).toEqual(pinned)
  expect((await adminSeasonsHandler(request('GET'), context)).jsonBody).toMatchObject({ backgroundRewards: [pinned] })
  expect(await activeSeasonBackgroundReward(config, winterSeason.endsAt)).toBeUndefined()
})

it('pins only actual default home scenes of active published seasons', async () => {
  const draft = await change('save', ready())
  expect(await activeSeasonBackgroundReward(config, start)).toBeUndefined()
  await change('publish', draft.definition)
  expect(await activeSeasonBackgroundReward(config, now)).toEqual({
    id: 'theme:hearth', seasonId: winterSeason.id, title: winterSeason.title, artwork: 'hearth',
  })
  expect(await activeSeasonBackgroundReward(config, start)).toEqual({
    id: 'theme:circuit', seasonId: draft.definition.id, title: draft.definition.title, artwork: 'circuit',
  })
})

it.each([
  { artwork: poster, when: now },
  { artwork: 'winter' as const, when: winterSeason.endsAt },
])('corrects old Winter welcome pins during or after the season, independently of promotional media ($artwork)', async ({ artwork, when }) => {
  const old = backgroundDefinitionForReward(winterSeason.id, { kind: 'background', title: winterSeason.title, artwork })
  db.row = { id: 'registry', userId: 'admin-season-registry-v1', kind: 'admin-season-registry', ttl: -1,
    records: [], audit: [], backgroundRewards: [old], _etag: 'seed' }
  const corrected = seasonBackgroundDefinition(winterSeason)
  expect(await activeSeasonBackgroundReward(config, when)).toEqual(when < winterSeason.endsAt ? corrected : undefined)
  expect(db.row.backgroundRewards).toEqual([corrected])
  const writes = db.writes
  await activeSeasonBackgroundReward(config, when)
  expect(db.writes).toBe(writes)
})

it('does not return a grant candidate after a pin write conflict', async () => {
  db.race = true
  await expect(activeSeasonBackgroundReward(config, now)).rejects.toMatchObject({ status: 409 })
  expect(db.row).toBeUndefined()
  db.race = false
  const reward = await activeSeasonBackgroundReward(config, now)
  expect(reward?.seasonId).toBe(winterSeason.id)
})
