import { expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { describeBackup, digest } from '../../src/tracks/trackBackup.js'
import { encodeContent } from '../../src/infrastructure/compressedContent.js'
import { TrackMarketplace, type PublicTrackRow, type TrackMarketplaceStore } from '../../src/marketplace/trackMarketplace.js'

const compiled = new URL('../../dist/apps/api/src/tracks/publicationValidation.js', import.meta.url).href
const source = (name: string) => new URL(`../../../../tests/fixtures/${name}`, import.meta.url)
it('loads the actual packaged validator and rejects malformed and incomplete tracks', async () => {
  const { validatePublication } = await import(compiled)
  expect(await validatePublication('{}')).toMatchObject({ valid: false, publishable: false })
  const draft = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
    track: { name: 'Draft', points: [], trees: [] } })
  expect(await validatePublication(draft)).toMatchObject({ valid: false, publishable: false })
})
it('validates an actual exported race track with the same bundled game codec', async () => {
  const { validatePublication } = await import(compiled)
  const raw = await readFile(source('desertSandAi.trackforge.json'), 'utf8')
  const parsed = JSON.parse(raw)
  const content = parsed.format === 'trackforge-track' ? raw : JSON.stringify({ format: 'trackforge-track', formatVersion: 1, track: parsed })
  const result = await validatePublication(content)
  expect(result).toMatchObject({ valid: true, publishable: false, creatorGhostVerified: false, preview: { points: expect.any(Array), closed: expect.any(Boolean) } })
  if (!result.valid || !result.preview) throw new Error('Missing validated circuit preview.')
  expect(result.preview.points.length).toBeLessThanOrEqual(128)
})

it('preserves bounded grass paint in an authored export without changing Career course identity', async () => {
  const { prepareOwnedCupTrack, validateCareerTrack, validatePublication } = await import(compiled)
  const { MAX_PAINT_CHUNKS, PAINT_GRID } = await import('../../../../src/domain/track/texturePaint.js')
  const raw = JSON.parse(await readFile(source('desertSandAi.trackforge.json'), 'utf8'))
  const track = { ...(raw.track ?? raw), id: 'grass-painted-circuit', origin: 'local', environmentId: 'grass' }
  const data = 'B'.padEnd(PAINT_GRID ** 2, 'A')
  const texturePaint = Array.from({ length: MAX_PAINT_CHUNKS }, (_, x) => ({ x, y: 0, data }))
  const released = await prepareOwnedCupTrack(JSON.stringify({ ...track, texturePaint }), track.id)
  if (!released) throw new Error('Unable to export the painted circuit.')
  expect(JSON.parse(released.content).track.texturePaint).toEqual(texturePaint)
  expect(await validatePublication(released.content)).toMatchObject({ valid: true })
  const plain = await prepareOwnedCupTrack(JSON.stringify(track), track.id)
  if (!plain) throw new Error('Unable to export the unpainted circuit.')
  expect(await validateCareerTrack(released.content)).toEqual(await validateCareerTrack(plain.content))
})

it('backs up large compact layers and freezes only the original Cup race fields', async () => {
  const { prepareOwnedCupTrack, prepareCupCourse, validateCareerTrack, validatePublication } = await import(compiled)
  const { splitStage } = await import('../../../../tests/fixtures/splitStage.js')
  const { zoneLayer } = await import('../../../../tests/fixtures/sceneryZoneLayers.js')
  const { encodeStoredCourse } = await import('../../../../src/domain/track/splitStorage.js')
  const { trackFileContent } = await import('../../../../src/domain/track/trackFile.js')
  const circuit = splitStage()
  const track = { ...circuit, origin: 'local' as const, sceneryZones: zoneLayer('rocky'),
    cityscapeAppearance: { sceneryZones: zoneLayer('city-park') } }
  const exported = await prepareOwnedCupTrack(JSON.stringify(encodeStoredCourse(track)), track.id)
  if (!exported) throw new Error('Unable to export the compact track.')
  expect(describeBackup('owner', exported.content, 1).revision).toBe(digest(exported.content))
  expect(await validatePublication(exported.content)).toMatchObject({ valid: true, track: {
    sceneryZones: track.sceneryZones, cityscapeAppearance: track.cityscapeAppearance,
  } })
  const plain = trackFileContent(circuit)
  expect(await validateCareerTrack(exported.content)).toEqual(await validateCareerTrack(plain))
  const cupId = `official-event-${digest(exported.content)}`
  const frozen = await prepareCupCourse(exported.content, cupId)
  expect(frozen).toMatchObject({ valid: true })
  expect(frozen).toEqual(await prepareCupCourse(plain, cupId))
})

it('rejects a published track and Cup course whose only checkpoint resolves to the start line', async () => {
  const { validatePublication, prepareCupCourse } = await import(compiled)
  const { asTrackId } = await import('../../../../src/domain/model.js')
  const { createStarterTrack } = await import('../../../../src/domain/track/starterTrack.js')
  const { serializeTrack } = await import('../../../../src/infrastructure/export/trackExport.js')
  const track = { ...createStarterTrack(asTrackId('start-only'), 1), start: { ratio: 0.5, reversed: false }, recoveryCheckpoints: [0.5] }
  const { content } = serializeTrack(track)
  const invalid = { valid: false, reason: expect.stringMatching(/checkpoint/i) }
  expect(await validatePublication(content)).toMatchObject(invalid)
  expect(await prepareCupCourse(content, `official-event-${digest(content)}`)).toMatchObject(invalid)
  const usable = serializeTrack({ ...track, recoveryCheckpoints: [0.5, 0.75] }).content
  expect(await validatePublication(usable)).toMatchObject({ valid: true })
  expect(await prepareCupCourse(usable, `official-event-${digest(usable)}`)).toMatchObject({ valid: true })
})

it('accepts reversed jump tracks only when the direction-aware shared readiness checks pass', async () => {
  const { validatePublication } = await import(compiled)
  const { reverseJumpCircuit } = await import('../../../../tests/fixtures/reverseJumpCircuit.js')
  const { serializeTrack } = await import('../../../../src/infrastructure/export/trackExport.js')
  const track = reverseJumpCircuit()
  expect(await validatePublication(serializeTrack(track).content)).toMatchObject({ valid: true })
  const invalid = { ...track, points: track.points.map(point => ({ ...point, structure: 'jump' as const })) }
  expect(await validatePublication(serializeTrack(invalid).content)).toMatchObject({
    valid: false, reason: expect.stringMatching(/jump/i),
  })
})

it('requires full race readiness and a valid signed creator ghost for marketplace publishing', async () => {
  const { validatePublication } = await import(compiled)
  const { parseTrackImport } = await import('../../../../src/application/library/trackImport.js')
  const { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } = await import('../../../../src/application/library/trackSignature.js')
  const raw = await readFile(source('desertSandAi.trackforge.json'), 'utf8')
  const parsed = parseTrackImport(raw)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  const keys = await createTrackSigningKey()
  const original = await serializeSignedTrack(parsed.track, async () => keys)
  const ghost = { car: 'blue', laps: 2, time: 1, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] }
  const reply = await serializeSignedTrackReply(original, ghost, async () => keys)
  expect(await validatePublication(reply)).toMatchObject({ valid: true, creatorGhostVerified: true, signedReply: true })
  expect(await validatePublication(JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
    track: { id: 'unfinished', name: 'Unfinished', points: [], trees: [] } }))).toMatchObject({ valid: false })
  const malformedGhost = JSON.parse(reply)
  malformedGhost.creatorChallenge.frames[1].t = 0
  expect(await validatePublication(JSON.stringify(malformedGhost))).toMatchObject({ valid: false })

  const sourceTrack = JSON.parse(raw).track
  const signedTrack = await serializeSignedTrack({ ...sourceTrack, creatorChallenge: ghost }, async () => keys)
  const store: TrackMarketplaceStore = {
    async publish(userId, localTrackId, content, { author, authorVerified, now }) {
      const row: PublicTrackRow = { id: 'published', trackId: digest(JSON.stringify(['public-track-v1', userId, localTrackId])),
        userId, localTrackId, kind: 'public-track', revision: digest(content), name: sourceTrack.name, author, authorVerified,
        publishedAt: now, payload: encodeContent(content, 6_000_000) }
      return row
    },
    async unpublish() {}, async list() { return { rows: [] } }, async read() { return null },
    async readVote() { return 0 }, async vote() { throw new Error('Not exercised by publication fixture') },
  }
  const marketplace = new TrackMarketplace(store, validatePublication)
  expect(await marketplace.publish('verified-user', sourceTrack.id, signedTrack, 10)).toMatchObject({
    name: sourceTrack.name, author: sourceTrack.creator.name, authorVerified: false, isOwner: true,
  })

  const pointRoute = { ...parsed.track, id: 'point-track', name: 'Point route', routeKind: 'point-to-point',
    points: [{ x: 0, y: 0, surface: 'street' }, { x: 1500, y: 0, surface: 'street' }], recoveryCheckpoints: [0.5] }
  const pointGhost = { ...ghost, laps: 1 }
  const signedPointRoute = await serializeSignedTrack({ ...pointRoute, creatorChallenge: pointGhost }, async () => keys)
  expect(await validatePublication(signedPointRoute)).toMatchObject({ valid: true, routeKind: 'point-to-point', creatorGhostVerified: true })
})

it('audits equivalent signed imports independently of replay and inbox marker', async () => {
  const { inspectPrivateTrack } = await import(compiled)
  const { parseSharedTrackImport } = await import('../../../../src/application/library/trackImport.js')
  const { createTrackSigningKey, serializeSignedTrack } = await import('../../../../src/application/library/trackSignature.js')
  const raw = await readFile(source('desertSandAi.trackforge.json'), 'utf8')
  const parsed = await parseSharedTrackImport(raw)
  if (!parsed.ok) throw new Error('Invalid track fixture.')
  const keys = await createTrackSigningKey()
  const signed = await serializeSignedTrack(parsed.track, async () => keys)
  const verified = await parseSharedTrackImport(signed)
  if (!verified.ok) throw new Error('Invalid signed fixture.')
  const track = { ...verified.track, id: 'a', origin: 'imported', signedSource: signed }
  const a = await inspectPrivateTrack(JSON.stringify({ ...track, inboxCourse: true }), 'a', '111')
  const b = await inspectPrivateTrack(JSON.stringify({ ...track, id: 'b', name: 'Circuit (2)' }), 'b', '111')
  expect(a).toMatchObject({ inbox: 'canonical', signedFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(b).toMatchObject({ inbox: 'none', numbered: true, signedFingerprint: a?.signedFingerprint })
})

it('resolves canonical Career course identity and compiled length from an actual track export', async () => {
  const { validateCareerTrack } = await import(compiled)
  const { parseSharedTrackImport } = await import('../../../../src/application/library/trackImport.js')
  const { courseIdentity } = await import('../../../../src/domain/track/courseIdentity.js')
  const { isDriverXpCourseLengthEligible } = await import('../../../../src/domain/progression/driverXp.js')
  const { TrackGeometryService } = await import('../../../../src/domain/track/trackGeometryService.js')
  const raw = await readFile(source('desertSandAi.trackforge.json'), 'utf8')
  const parsed = await parseSharedTrackImport(raw)
  if (!parsed.ok) throw new Error(parsed.message)
  const length = new TrackGeometryService().get(parsed.track).path.totalLength
  const result = await validateCareerTrack(raw)
  expect(result).toMatchObject({ valid: true, course: courseIdentity(parsed.track), length })
  expect(isDriverXpCourseLengthEligible(length)).toBe(true)
})


it('converts only authored, race-ready personal sync content to the current export envelope', async () => {
  const { prepareOwnedCupTrack, validatePublication } = await import(compiled)
  const raw = JSON.parse(await readFile(source('desertSandAi.trackforge.json'), 'utf8'))
  const track = { ...(raw.track ?? raw), id: 'my-cup-track', origin: 'local', creator: { id: 'local-creator', name: 'Driver' } }
  const result = await prepareOwnedCupTrack(JSON.stringify(track), track.id)
  expect(result).toMatchObject({ name: expect.any(String), preview: { points: expect.any(Array) } })
  expect(await validatePublication(result?.content)).toMatchObject({ valid: true })
  expect(await prepareOwnedCupTrack(JSON.stringify(track), 'other-key')).toBeUndefined()
  expect(await prepareOwnedCupTrack(JSON.stringify({ ...track, origin: 'imported' }), track.id)).toBeUndefined()
  expect(await prepareOwnedCupTrack(JSON.stringify({ ...track, points: [] }), track.id)).toBeUndefined()
})

it('validates both roads before publishing and freezing a split stage', async () => {
  const { validatePublication, prepareCupCourse } = await import(compiled)
  const { splitStage } = await import('../../../../tests/fixtures/splitStage.js')
  const { serializeTrack } = await import('../../../../src/infrastructure/export/trackExport.js')
  const stage = splitStage()
  const { content } = serializeTrack(stage)
  expect(await validatePublication(content)).toMatchObject({ valid: true })
  const frozen = await prepareCupCourse(content, `official-event-${digest(content)}`)
  expect(frozen).toMatchObject({ valid: true })
  const stored = JSON.parse(frozen.content)
  expect(stored.points).toBeUndefined()
  expect(stored.roadLayout).toMatchObject({ version: 1, splits: [{ id: 'detour' }] })
  const { validatedCourse } = await import('../../../../src/application/race/remoteCupCourseCache.js')
  const restored = await validatedCourse({
    trackId: stored.id, content: frozen.content, contentDigest: digest(frozen.content),
  }, stored.id)
  expect(restored.splits?.[0]?.id).toBe('detour')
  const invalid = serializeTrack({ ...stage, recoveryCheckpoints: [0.5] })
  expect(await validatePublication(invalid.content)).toMatchObject({ valid: false })
})
