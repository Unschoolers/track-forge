import { afterEach, expect, it, vi } from 'vitest'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { shareTrack, serializeSharedTrack, serializeTrack } from '@/infrastructure/export/trackExport'
import { TrackLibraryService } from '@/application/library/trackLibraryService'
import type { Track, TrackId } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { InboxGhostReply } from '@/ui/components/ghostChallengeReply'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { RaceResult } from '@/application/race/raceSession'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { SavedChallengeReply, SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'

vi.mock('@/infrastructure/storage/trackSigningKeyStore', async () => {
  const { createTrackSigningKey } = await import('@/application/library/trackSignature')
  let keys: ReturnType<typeof createTrackSigningKey> | undefined
  return { getTrackSigningKeys: () => keys ??= createTrackSigningKey() }
})

const track = createStarterTrack(asTrackId('share'), 1)
afterEach(() => vi.unstubAllGlobals())

it('shares a portable track file with the challenge text', async () => {
  let payload: ShareData | undefined
  vi.stubGlobal('navigator', { canShare: () => true, share: async (data: ShareData) => { payload = data } })
  expect(await shareTrack(track, 'Beat my time')).toBe(true)
  expect(payload?.title).toBe('Wheeligans challenge')
  expect(payload?.text).toBe('Beat my time')
  const file = payload?.files?.[0]
  expect(file?.name).toMatch(/\.trackforge$/)
  const content = await file?.text()
  expect(await parseSharedTrackImport(content ?? '')).toMatchObject({ ok: true, signedSource: content })
})

it('returns false when sharing fails and true when the user cancels', async () => {
  vi.stubGlobal('navigator', { canShare: () => true, share: async () => { throw new Error('unavailable') } })
  expect(await shareTrack(track)).toBe(false)
  vi.stubGlobal('navigator', { canShare: () => true, share: async () => { throw new DOMException('Canceled', 'AbortError') } })
  expect(await shareTrack(track)).toBe(true)
})

it('rejects sharing a system-owned seeded circuit before opening the platform share sheet', async () => {
  const openShare = vi.fn()
  vi.stubGlobal('navigator', { canShare: () => true, share: openShare })
  const seeded = { ...track, origin: 'seeded' as const,
    creator: { id: 'trackforge-system', name: 'Track Forge' } }
  await expect(shareTrack(seeded)).rejects.toThrow('Built-in tracks cannot be shared.')
  expect(openShare).not.toHaveBeenCalled()
})

it('keeps the creator ghost and author in the signed shared track', async () => {
  const creatorChallenge = { car: 'blue' as const, laps: 1 as const, time: 1, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 1, x: 4, y: 3, angle: 0, z: 0, structureRunId: null },
  ] }
  let payload: ShareData | undefined
  vi.stubGlobal('navigator', { canShare: () => true, share: async (data: ShareData) => { payload = data } })
  const authored = { ...track, creator: { id: 'creator-123', name: 'Julien' } }
  expect(await shareTrack(authored, undefined, creatorChallenge)).toBe(true)
  const content = await payload?.files?.[0]?.text()
  const imported = await parseSharedTrackImport(content ?? '')
  expect(imported).toMatchObject({ ok: true, track: { creator: authored.creator, creatorChallenge } })
})

it('preserves the signed payload across exports and re-exports a legacy themed import with a fresh library ID', async () => {
  const source = { ...track, name: 'QA Shared Circuit' }
  const first = JSON.parse(await serializeSharedTrack(source))
  const second = JSON.parse(await serializeSharedTrack(source))
  expect(first).toMatchObject({ format: 'trackforge-track', formatVersion: 2, signature: { algorithm: 'ECDSA-P256-SHA256' } })
  expect(second.track).toEqual(first.track)
  expect(second.signature.publicKey).toEqual(first.signature.publicKey)
  const scenery = [{ kind: 'desert-cactus' as const, x: 82, y: -162 }]
  const legacy = serializeTrack({ ...source, name: 'Dune Loop', environmentId: 'desert', scenery })
  const decoded = await parseSharedTrackImport(legacy.content)
  if (!decoded.ok) throw new Error(decoded.message)
  const tracks = new Map<TrackId, Track>([[source.id, source]])
  const library = new TrackLibraryService({
    trackStore: {
      list: () => [...tracks.values()], find: id => tracks.get(id),
      save: value => { tracks.set(value.id, value); return true },
      remove: id => tracks.delete(id),
    },
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    createId: () => asTrackId('legacy-import'), now: () => 42,
  })
  const imported = await library.importShared(decoded.track)
  if (!imported.ok) throw new Error(imported.message)
  expect(imported.track).toMatchObject({ id: 'legacy-import', origin: 'imported', name: 'Dune Loop', environmentId: 'desert', scenery })
  expect(imported.track.id).not.toBe(source.id)
  const roundTrip = JSON.parse(await serializeSharedTrack(imported.track))
  expect(roundTrip.signature.publicKey).toEqual(first.signature.publicKey)
  expect(roundTrip.track).toMatchObject({ name: 'Dune Loop', environmentId: 'desert', scenery })
})

it('does not expose the private inbox route in portable track exports or accept it from an external file', async () => {
  const inboxChallengeOrigin = { id: `1796688000000:${'a'.repeat(64)}`, owner: 'private-account' }
  const source = { ...track, inboxChallengeOrigin }
  const ghost = { car: 'blue' as const, laps: 1 as const, time: 1, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] }
  expect(serializeTrack(source).content).not.toContain('private-account')
  expect(await serializeSharedTrack(source, ghost)).not.toContain('private-account')
  const envelope = JSON.parse(serializeTrack(source).content)
  envelope.track.inboxChallengeOrigin = inboxChallengeOrigin
  envelope.track.origin = 'imported'
  const imported = await parseSharedTrackImport(JSON.stringify(envelope))
  expect(imported.ok).toBe(true)
  if (imported.ok) expect(imported.track.inboxChallengeOrigin).toBeUndefined()
})

it('sends directly from a restored track only for the receiving account', async () => {
  const ghost = (time: number) => ({ car: 'blue' as const, laps: 1 as const, time, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: time, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] })
  const origin = { id: `1796688000000:${'a'.repeat(64)}`, owner: 'account-a' }
  const signedSource = await serializeSharedTrack(track, ghost(5))
  const restored = decodeTrack(JSON.parse(JSON.stringify({ ...track, origin: 'imported',
    signedSource, creatorChallenge: ghost(5), inboxChallengeOrigin: origin })), 600)
  if (!restored) throw new Error('Failed to restore signed ghost')
  const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
    playerPlace: 1, playerTime: 4, newRecord: false, standings: [], highScores: [], ghostTime: 5 }
  let owner = 'account-b'
  let epoch = 1
  const send = vi.fn().mockRejectedValueOnce(new CloudHttpError('http', 426)).mockResolvedValue(undefined)
  const cloud = { snapshot: () => ({ userId: owner }), accountEpoch: () => epoch, replyTrackChallenge: send } as unknown as CloudProgressPort
  const rows = new Map<string, SavedChallengeReply>()
  const store: SavedChallengeReplyStore = {
    put: async row => { rows.set(row.operationId, row) },
    list: async user => [...rows.values()].filter(row => row.owner === user),
    remove: async id => { rows.delete(id) },
  }
  const presenter = new InboxGhostReply(store)
  expect(presenter.action(restored, ghost(4), result, cloud)).toBeUndefined()
  owner = origin.owner
  epoch++
  const reply = presenter.action(restored, ghost(4), result, cloud)
  if (!reply) throw new Error('Missing restored reply')
  await reply.send()
  expect(reply.status).toBe('ready')
  expect(send).not.toHaveBeenCalled()
  reply.reaction = 'skull'
  await reply.send()
  expect(reply.status).toBe('failed')
  expect(reply.errorMessage).toContain('saved. Update Wheeligans, then open Inbox')
  const first = send.mock.calls[0]
  expect(first).toEqual([origin.id, expect.any(String), 'skull', undefined,
    expect.objectContaining({ operationId: expect.any(String), policyVersion: expect.any(String) })])
  expect(rows.size).toBe(1)
  vi.resetModules()
  const { savedReplyDrafts, savedReplyAction } = await import('@/ui/components/savedChallengeReplyActions')
  expect(await savedReplyDrafts(store, 'other-account')).toHaveLength(0)
  const drafts = await savedReplyDrafts(store, origin.owner)
  expect(send).toHaveBeenCalledTimes(1)
  const restoredDraft = drafts[0]
  if (!restoredDraft) throw new Error('Missing saved winning ghost')
  const retry = savedReplyAction(restoredDraft, cloud, () => owner === origin.owner, () => ['skull'])
  expect(retry.reaction).toBe('skull')
  await retry.send()
  expect(retry.status).toBe('sent')
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1]).toEqual(first)
  expect(rows.size).toBe(0)
})
