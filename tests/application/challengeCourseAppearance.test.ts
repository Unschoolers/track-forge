import { describe, expect, it } from 'vitest'
import { canonicalChallengeTrack, canonicalInboxTrackId, findCanonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { challengeCourseLayout, matchingChallengeCourse, verifiedChallengeCourse } from '@/application/library/challengeCourseIdentity'
import { parseReplayTrackImport, parseSharedTrackImport } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { friendChallengeSetup } from '@/application/race/friendChallengeSetup'
import { restoreLastChallenge } from '@/application/race/restoreLastChallenge'
import { asTrackId, type CreatorGhostChallenge, type Track } from '@/domain/model'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { createStarterTrack } from '@/domain/track/starterTrack'

const tree = { x: 38, y: 56, season: 'winter', variant: 2 } as const
const prop = { kind: 'city-house', x: 100, y: 160, rotation: 180, scale: 1.15, variant: 4, facing: 'south' } as const
const track: Track = {
  ...createStarterTrack(asTrackId('scenery-challenge'), 1),
  origin: 'local', environmentId: 'cityscape', trees: [tree], scenery: [prop], raceRevision: 42,
}
const ghost: CreatorGhostChallenge = { car: 'blue', laps: 1, time: 5, frames: [
  { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
  { t: 5, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
] }
const origin = { owner: 'account', id: `1796688000000:${'a'.repeat(64)}` }

async function signedChallenge() {
  const keys = await createTrackSigningKey()
  const getKeys = async () => keys
  const content = await serializeSignedTrack(track, getKeys)
  const reply = await serializeSignedTrackReply(content, ghost, createTrackSigningKey)
  const parsed = await parseSharedTrackImport(reply)
  if (!parsed.ok || !parsed.signedSource || !parsed.signedChallengeSource) throw new Error('Expected a signed reply')
  const source: Track = { ...parsed.track, signedSource: parsed.signedSource, signedChallengeSource: parsed.signedChallengeSource }
  const signer = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))))
  return { reply, source, signer, getKeys }
}

function savedChallenge(course: Track, source: Track, content: string) {
  const setup = friendChallengeSetup({ ...source, inboxChallengeOrigin: origin })
  if (!setup) throw new Error('Expected locked challenge conditions')
  return {
    race: { trackId: course.id, course: courseIdentity(course), setup, challenge: origin },
    store: { list: async () => [{ owner: origin.owner, trackId: course.id, messageId: origin.id, content }],
      put: async () => undefined },
  }
}

describe('signed challenges with scenery appearance', () => {
  it('reopens the signed appearance and ghost after a cosmetic edit to an owned course', async () => {
    const { source, signer, reply } = await signedChallenge()
    const edited: Track = { ...track, scenery: [{ ...prop, variant: 1, facing: 'west' }], trees: [{ ...tree, variant: 3 }] }
    const { race, store } = savedChallenge(edited, source, reply)

    const rematch = await restoreLastChallenge(race, edited, store, async () => signer)
    expect(rematch).toMatchObject({ id: edited.id, raceRevision: edited.raceRevision, creatorChallenge: ghost,
      signedSource: source.signedSource, signedChallengeSource: reply, trees: [tree], scenery: [prop] })
    expect(edited).toMatchObject({ trees: [{ variant: 3 }], scenery: [{ variant: 1, facing: 'west' }] })
    expect(await verifiedChallengeCourse(rematch)).toBeDefined()
    await expect(restoreLastChallenge(race, edited, store, async () => 'other-signer')).rejects.toThrow('Saved challenge course changed.')
    await expect(restoreLastChallenge(race, { ...edited, scenery: [{ ...prop, rotation: 0 }] }, store, async () => signer))
      .rejects.toThrow('Saved challenge course changed.')
  })

  it('reuses a mixed-version import when facing and variants can be restored from the verified original', async () => {
    const { source, reply, getKeys } = await signedChallenge()
    const legacy = await parseReplayTrackImport(reply)
    if (!legacy.ok || !legacy.signedSource) throw new Error('Expected a legacy signed projection')
    const id = asTrackId('legacy-copy')
    const candidate = canonicalChallengeTrack({ ...legacy.track, id, signedSource: legacy.signedSource, raceRevision: 6 })
    const found = await findCanonicalChallengeTrack(source, [candidate])
    expect(found).toBe(candidate)
    expect(challengeCourseLayout(source)).toBe(challengeCourseLayout(legacy.track))
    expect(await canonicalInboxTrackId(source)).toBe(await canonicalInboxTrackId(candidate))
    expect(await matchingChallengeCourse(source, candidate)).toBeDefined()
    const { race, store } = savedChallenge(candidate, source, reply)
    await expect(restoreLastChallenge(race, candidate, store)).resolves.toMatchObject({ id, creatorChallenge: ghost,
      signedChallengeSource: reply, trees: [tree], scenery: [prop] })
    expect(candidate.trees[0]?.variant).toBeUndefined()
    expect(candidate.scenery?.[0]?.variant).toBeUndefined()
    expect(candidate.scenery?.[0]?.facing).toBeUndefined()

    const revised = await serializeSignedTrack({ ...track, trees: [{ ...tree, variant: 1 }], scenery: [{ ...prop, facing: 'north' }] }, getKeys)
    const parsed = await parseSharedTrackImport(revised)
    if (!parsed.ok || !parsed.signedSource) throw new Error('Expected revised signed track')
    const restyled = { ...parsed.track, signedSource: parsed.signedSource }
    expect(await findCanonicalChallengeTrack(restyled, [candidate])).toBe(candidate)
    expect(await canonicalInboxTrackId(restyled)).toBe(await canonicalInboxTrackId(source))
    expect(await findCanonicalChallengeTrack(source, [{ ...candidate, trees: [{ ...tree, variant: 1 }] }])).toBeUndefined()
    expect(await findCanonicalChallengeTrack(source, [{ ...candidate, scenery: [{ ...prop, facing: 'west' }] }])).toBeUndefined()
    expect(await findCanonicalChallengeTrack(source, [{ ...candidate, scenery: [{ ...prop, x: prop.x + 1 }] }])).toBeUndefined()
  })
})
