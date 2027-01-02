import { expect, it, vi } from 'vitest'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { parseReplayTrackImport, parseSharedTrackImport, parseTrackImport } from '@/application/library/trackImport'
import { DriftPublicationCapture } from '@/application/race/driftPublicationCapture'
import { prepareDriftPreview } from '@/application/race/driftPreview'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { street, type Layout } from '@/domain/race/driftLayouts'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { trackFileContent } from '@/domain/track/trackFile'
import { encodeContent } from '../../src/infrastructure/compressedContent.js'
import { publicTrackId, type PublicTrackRow, type TrackMarketplaceStore } from '../../src/marketplace/trackMarketplace.js'
import type * as Marketplace from '../../src/marketplace/trackMarketplace.js'
import { digest, MAX_TRACK_BYTES } from '../../src/tracks/trackBackup.js'
import type * as PublicationValidator from '../../src/tracks/publicationValidation.js'

const compiled = new URL('../../dist/apps/api/src/tracks/publicationValidation.js', import.meta.url).href
const compiledMarketplace = new URL('../../dist/apps/api/src/marketplace/trackMarketplace.js', import.meta.url).href
const layout: Layout = { routeKind: 'point-to-point', laps: 1, seconds: 25,
  points: street([{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 950, y: 0 }, { x: 1500, y: 0 }]) }

function finishSavedDrift(course: Layout) {
  const blue = { steering: 6, rearGrip: 5, power: 5, braking: 4 }
  const capture = new DriftPublicationCapture('blue', blue)
  const { track, setup } = prepareDriftPreview(course, 'blue', { driftBuilds: { ...DEFAULT_DRIFT_BUILDS, blue }, pedalMode: 'auto' }, capture)
  const race = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 },
  })
  const input = { steering: 0, throttle: 1, braking: false }
  race.start(track, setup)
  for (let frame = 0; frame < 20 && race.snapshot().state?.phase === 'countdown'; frame++) race.advance(0.2, input)
  expect(race.snapshot().state?.phase).toBe('running')
  race.resetPlayer()
  for (let frame = 0; frame < 100 && !race.snapshot().result; frame++) race.advance(0.2, input)
  expect(race.snapshot().result?.outcome).toBe('finished')
  race.destroy()
  const proof = capture.completed()
  if (!proof) throw new Error('Expected the actual Drift run to produce a proof.')
  return proof
}

it('publishes a densely drawn Drift course after replaying the applied controls through the packaged worker', async () => {
  const { validatePublication, validateCareerTrack }: typeof PublicationValidator = await import(compiled)
  const { TrackMarketplace }: typeof Marketplace = await import(compiledMarketplace)
  // At 2× zoom the Race editor inserts a control at most every 60 world units.
  const dense = { ...layout, points: street(Array.from({ length: 26 }, (_, i) => ({ x: i * 60, y: 0 }))) }
  const track = { ...trackFromDriftLayout(dense, 'Drift test gate'), id: asTrackId('drift-publish-test'), origin: 'local' as const }
  const content = await serializeSignedTrack(track, createTrackSigningKey)
  const proof = finishSavedDrift(dense)
  expect(proof.controls.some(([, , throttle]) => throttle < 1)).toBe(true)
  expect(proof.controls.some(([, , , , recover]) => recover === 1)).toBe(true)
  let saved: PublicTrackRow | null = null
  const store: TrackMarketplaceStore = {
    async publish(userId, localTrackId, signedContent, { author, authorVerified, now, discovery, preview }) {
      saved = { id: 'published', trackId: publicTrackId(userId, localTrackId), kind: 'public-track', revision: digest(signedContent),
        userId, localTrackId, name: track.name, author, authorVerified, publishedAt: now,
        ...discovery, ...(preview ? { preview } : {}), payload: encodeContent(signedContent, MAX_TRACK_BYTES) }
      return saved
    },
    async unpublish() {}, async read() { return saved }, async list() { return { rows: saved ? [saved] : [] } },
    async readVote() { return 0 }, async vote() { throw new Error('Vote is outside this test.') },
  }
  const market = new TrackMarketplace(store, validatePublication, {
    blocked: async () => [], suspended: async () => false, suspendedAmong: async () => new Set(), setBlock: async () => {}, report: async () => {},
  })
  await expect(market.publish('owner', track.id, content, 10)).rejects.toMatchObject({ status: 400 })
  await expect(market.publish('owner', track.id, content, 10, { driftProof: { ...proof, controls: [[1, 0, 1, 0, 0]] } }))
    .rejects.toMatchObject({ status: 400 })
  const listing = await market.publish('owner', track.id, content, 10, { driftProof: proof })
  expect(listing).toMatchObject({ drift: track.drift, routeKind: 'point-to-point', isOwner: true, revision: digest(content) })
  expect(listing).not.toHaveProperty('ghostTime')
  expect(await market.download('driver', listing.trackId)).toMatchObject({ content, drift: track.drift })
  await expect(market.rankedRevision('driver', listing.trackId, listing.revision)).rejects.toMatchObject({ status: 404 })
  const selected = await market.cupRevision('driver', listing.trackId, listing.revision, 'drift')
  const { preparePublishedDrift, prepareOwnedCupTrack }: typeof PublicationValidator = await import(compiled)
  const published = await preparePublishedDrift(selected.content)
  const owned = await prepareOwnedCupTrack(JSON.stringify(track), track.id)
  expect(published).toMatchObject({ name: track.name, drift: track.drift })
  expect(owned).toEqual(published)
  if (!published) throw new Error('Missing Cup export.')
  expect(await validatePublication(published.content)).toMatchObject({ valid: true, name: track.name })
  await expect(market.cupRevision('driver', listing.trackId, digest('changed'), 'drift')).rejects.toMatchObject({ status: 404 })
  await expect(validateCareerTrack(content)).resolves.toMatchObject({ valid: false })
})

it('uses distinct authored and signed export versions and excludes Drift from race replay imports', async () => {
  const track = trackFromDriftLayout(layout, 'Drift transport')
  const authored = trackFileContent(track)
  expect(JSON.parse(authored)).toMatchObject({ formatVersion: 9 })
  expect(parseTrackImport(authored)).toMatchObject({ ok: true, track: { drift: track.drift } })
  const signed = await serializeSignedTrack(track, createTrackSigningKey)
  expect(JSON.parse(signed)).toMatchObject({ formatVersion: 10 })
  await expect(parseSharedTrackImport(signed)).resolves.toMatchObject({ ok: true, track: { drift: track.drift } })
  await expect(parseSharedTrackImport(signed.replace('"formatVersion":10', '"formatVersion":2'))).resolves.toMatchObject({ ok: false })
  await expect(parseReplayTrackImport(signed)).resolves.toMatchObject({ ok: false })
})
