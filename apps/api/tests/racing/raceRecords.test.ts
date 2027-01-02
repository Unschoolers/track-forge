import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { expect, it, vi } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { VerifiedGhostSigner, verifyGhostCertificate } from '../../src/verification/verifiedGhostCertificate.js'
import { describeBackup, digest, type TrackBackupRevision } from '../../src/tracks/trackBackup.js'
import { describeVerifiedRace, RankedRecords, type RankedRecord, type StoredRecord, type VerifiedRace } from '../../src/racing/raceRecords.js'
import { leaderboardIdentity, type RankedCategory } from '../../src/racing/rankedIdentity.js'

const now = Date.UTC(2026, 10, 29)
const track = describeBackup('111', JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
  track: { id: 'local-1', name: 'Race', points: [] } }), now)
const category: RankedCategory = { trackId: track.trackId, revision: track.revision,
  physicsVersion: 'v1', car: 'blue', difficulty: 'hard', mode: 'time-trial', routeKind: 'circuit',
  direction: 'forward', laps: 2, build: 'stock' }
const board = leaderboardIdentity(category)
const race = (seconds: number, sessionId = 'server-session-0001', userId = '111'): VerifiedRace => ({
  sessionId, userId, category, finishedAt: now, timeMicros: seconds * 1_000_000,
  frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: seconds, x: 100, y: 0, angle: 0, z: 0, structureRunId: null }],
})

function fixture() {
  const rows = new Map<string, StoredRecord>()
  const tracks = new Map<string, TrackBackupRevision>([[`${track.trackId}:${track.revision}`, track]])
  const blobs = new Map<string, string>()
  let etag = 0
  const key = (leaderboardId: string, id: string) => `${leaderboardId}:${id}`
  const read = vi.fn(async (leaderboardId: string, id: string) => structuredClone(rows.get(key(leaderboardId, id)) ?? null))
  const create = vi.fn(async (record: RankedRecord) => {
    const id = key(record.leaderboardId, record.id)
    if (rows.has(id)) return false
    rows.set(id, { ...structuredClone(record), _etag: String(++etag) })
    return true
  })
  const replace = vi.fn(async (record: RankedRecord, previous: string) => {
    const id = key(record.leaderboardId, record.id)
    if (rows.get(id)?._etag !== previous) return false
    rows.set(id, { ...structuredClone(record), _etag: String(++etag) })
    return true
  })
  const top = vi.fn(async (id: string, userId: string, trackId: string, revision: string) => [...rows.values()].filter(row =>
    row.leaderboardId === id && row.userId === userId && row.category.trackId === trackId && row.category.revision === revision))
  const readBlob = vi.fn(async (id: string) => blobs.get(id) ?? null)
  const createBlob = vi.fn(async (id: string, content: string) => {
    if (blobs.has(id) && blobs.get(id) !== content) throw Error('Immutable conflict')
    blobs.set(id, content)
  })
  const service = new RankedRecords({
    read: async (id, revision) => tracks.get(`${id}:${revision}`) ?? null,
  }, { read, create, replace, top }, { read: readBlob, createOnly: createBlob })
  return { service, rows, blobs, read, create, replace, top, readBlob, createBlob }
}

it('keeps the fastest verified run across concurrent writes and equal/slower retries', async () => {
  const { service, rows } = fixture()
  await Promise.all([service.commit(race(42, 'server-session-0001'), now),
    service.commit(race(39, 'server-session-0002'), now),
    service.commit(race(40, 'server-session-0003'), now)])
  expect(rows.size).toBe(1)
  expect(await service.commit(race(50, 'server-session-0004'), now)).toMatchObject({ improved: false, best: { time: 39 } })
  expect(await service.commit(race(39, 'server-session-0005'), now)).toMatchObject({ improved: false, best: { time: 39 } })
  expect(await service.commit(race(39, 'server-session-0002'), now)).toMatchObject({ improved: false, best: { time: 39 } })
  const ghost = JSON.parse(await service.ghost('111', track.trackId, track.revision, board))
  expect(ghost).toMatchObject({ leaderboardId: board, time: 39, car: 'blue' })
  expect((await service.leaderboard('111', track.trackId, track.revision, board))[0]).toMatchObject({ time: 39, mine: true })
  expect(JSON.stringify(await service.leaderboard('111', track.trackId, track.revision, board))).not.toContain('userId')
  await expect(service.commit(race(38, 'server-session-0002'), now)).rejects.toMatchObject({ status: 409 })
})

it('rejects other accounts before record and blob access', async () => {
  const { service, read, top, createBlob, readBlob } = fixture()
  await expect(service.commit(race(20, 'server-session-0001', '222'), now)).rejects.toMatchObject({ status: 404 })
  await expect(service.leaderboard('222', track.trackId, track.revision, board)).rejects.toMatchObject({ status: 404 })
  await expect(service.ghost('222', track.trackId, track.revision, board)).rejects.toMatchObject({ status: 404 })
  expect(read).not.toHaveBeenCalled()
  expect(top).not.toHaveBeenCalled()
  expect(createBlob).not.toHaveBeenCalled()
  expect(readBlob).not.toHaveBeenCalled()
})

it('preserves the old best when ghost or metadata persistence fails', async () => {
  const { service, replace, createBlob } = fixture()
  await service.commit(race(42), now)
  createBlob.mockRejectedValueOnce(Error('blob failure'))
  await expect(service.commit(race(39, 'server-session-0002'), now)).rejects.toThrow('blob failure')
  replace.mockRejectedValueOnce(Error('database failure'))
  await expect(service.commit(race(39, 'server-session-0002'), now)).rejects.toThrow('database failure')
  expect(JSON.parse(await service.ghost('111', track.trackId, track.revision, board)).time).toBe(42)
  expect(await service.commit(race(39, 'server-session-0002'), now)).toMatchObject({ improved: true })
})

it.each(['create', 'replace'] as const)('recovers the same verified result when the best pointer %s acknowledgement is lost', async operation => {
  const { service, rows, blobs, create, replace } = fixture()
  const candidate = race(39, 'server-session-0002')
  if (operation === 'replace') {
    await service.commit(race(42), now)
    const write = replace.getMockImplementation()
    if (!write) throw new Error('Missing replacement implementation.')
    replace.mockImplementationOnce(async (record, etag) => {
      if (!await write(record, etag)) throw new Error('Expected best pointer CAS to succeed.')
      throw new Error('Best pointer acknowledgement lost.')
    })
  } else {
    const write = create.getMockImplementation()
    if (!write) throw new Error('Missing creation implementation.')
    create.mockImplementationOnce(async record => {
      if (!await write(record)) throw new Error('Expected best pointer creation to succeed.')
      throw new Error('Best pointer acknowledgement lost.')
    })
  }
  await expect(service.commit(candidate, now)).rejects.toThrow('Best pointer acknowledgement lost.')
  const persisted = [...rows.values()][0]
  await expect(service.commit(candidate, now)).resolves.toMatchObject({ improved: false, best: { time: 39 } })
  expect([...rows.values()]).toEqual([persisted])
  expect(blobs.size).toBe(operation === 'replace' ? 2 : 1)
  expect(create).toHaveBeenCalledOnce()
  expect(replace).toHaveBeenCalledTimes(operation === 'replace' ? 1 : 0)
})

it('detects corrupted ghosts and invalid verifier output', async () => {
  const { service, blobs } = fixture()
  await service.commit(race(42), now)
  for (const key of blobs.keys()) blobs.set(key, 'corrupt')
  await expect(service.ghost('111', track.trackId, track.revision, board)).rejects.toThrow('corrupted')
  const good = race(42)
  expect(() => describeVerifiedRace({ ...good, frames: [{ ...requireFixture(good.frames[0]), t: 1 }, requireFixture(good.frames[1])] }, now)).toThrow('full race')
  expect(() => describeVerifiedRace({ ...good, timeMicros: -1 }, now)).toThrow()
  expect(() => describeVerifiedRace({ ...good, frames: [...good.frames, requireFixture(good.frames[1])] }, now)).toThrow('frame')
  expect(() => describeVerifiedRace({ ...good, frames: [{ ...requireFixture(good.frames[0]), x: Infinity }, requireFixture(good.frames[1])] }, now)).toThrow('frame')
  expect(describeVerifiedRace(good, now).record.ghostDigest).toBe(digest(describeVerifiedRace(good, now).content))
})

it('allows only server-authorized stock public runs and rechecks access before publishing a best pointer', async () => {
  const { service, rows, createBlob } = fixture()
  const signer = new VerifiedGhostSigner(generateKeyPairSync('ed25519').privateKey)
  const publicRace = { ...race(39, 'server-session-0001', '222'), proofHash: digest('proof'),
    category: { ...category, trackId: digest('public-track'), difficulty: 'normal' as const } }
  const authorize = vi.fn(async () => {})
  await expect(service.commitPublic(publicRace, now, authorize, signer)).resolves.toMatchObject({ improved: true, best: { time: 39, mine: true } })
  expect(rows.size).toBe(1)
  const stored = [...rows.values()][0]
  if (!stored) throw new Error('Missing signed record.')
  const signedContent = describeVerifiedRace(publicRace, now).content
  expect(verifyGhostCertificate(stored, signedContent, signer.publicVerificationKey())).toBe(true)
  expect(verifyGhostCertificate(stored, `${signedContent} `, signer.publicVerificationKey())).toBe(false)
  expect(verifyGhostCertificate({ ...stored, timeMicros: stored.timeMicros - 1 }, signedContent, signer.publicVerificationKey())).toBe(false)
  expect(authorize).toHaveBeenCalledTimes(2)
  await expect(service.commit(publicRace, now)).rejects.toMatchObject({ status: 404 })
  await expect(service.leaderboard('222', publicRace.category.trackId, publicRace.category.revision, leaderboardIdentity(publicRace.category))).rejects.toMatchObject({ status: 404 })
  await expect(service.commitPublic({ ...publicRace, category: { ...publicRace.category, build: digest('tuned') } }, now, authorize, signer)).rejects.toMatchObject({ status: 400 })
  const changed = vi.fn(async () => {}).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Publication withdrawn'))
  await expect(service.commitPublic({ ...publicRace, sessionId: 'server-session-0002', timeMicros: 38_000_000, frames: [
    requireFixture(publicRace.frames[0]), { ...requireFixture(publicRace.frames[1]), t: 38 },
  ] }, now, changed, signer)).rejects.toThrow('Publication withdrawn')
  expect([...rows.values()][0]?.timeMicros).toBe(39_000_000)
  expect(createBlob).toHaveBeenCalledTimes(2)
})

it('requires an owned revision and trusted certificate before reusing a private verified best', async () => {
  const { service, createBlob } = fixture()
  const signer = new VerifiedGhostSigner(generateKeyPairSync('ed25519').privateKey)
  const proof = { ...race(39), category: { ...category, difficulty: 'normal' as const, laps: 1 }, proofHash: digest('owned proof') }
  const leaderboard = leaderboardIdentity(proof.category)
  const fence = vi.fn(async () => {})
  await expect(service.commitOwnedVerified({ ...proof, userId: '222' }, now, fence, signer)).rejects.toMatchObject({ status: 404 })
  expect(createBlob).not.toHaveBeenCalled()
  await service.commit(proof, now)
  await expect(service.certifiedGhost('111', track.trackId, track.revision, leaderboard, signer.publicVerificationKey())).rejects.toMatchObject({ status: 409 })
  expect(await service.commitOwnedVerified(proof, now, fence, signer)).toMatchObject({ improved: false })
  const certified = await service.certifiedGhost('111', track.trackId, track.revision, leaderboard, signer.publicVerificationKey())
  expect(verifyGhostCertificate(certified.record, certified.content, signer.publicVerificationKey())).toBe(true)
  await expect(service.certifiedGhost('222', track.trackId, track.revision, leaderboard, signer.publicVerificationKey())).rejects.toMatchObject({ status: 404 })
})
