import { findCanonicalChallengeTrack, selectReceivedChallenge } from '@/application/library/canonicalChallengeTrack'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { LastRace } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { friendChallengeSetup } from './friendChallengeSetup'

/** Resolve only the exact authenticated inbox message, never a personal best or another opponent. */
export async function restoreLastChallenge(race: LastRace, canonical: Track, store?: ReceivedChallengeGhostStore,
  localSigner?: () => Promise<string>): Promise<Track> {
  const origin = race.challenge
  if (!origin || !store || race.trackId !== canonical.id) throw new Error('Saved challenge unavailable.')
  const record = (await store.list(origin.owner, canonical.id)).find(item =>
    item.owner === origin.owner && item.trackId === canonical.id && item.messageId === origin.id)
  if (!record) throw new Error('Saved challenge was evicted.')
  const parsed = await parseSharedTrackImport(record.content)
  if (!parsed.ok || !parsed.signedSource || !parsed.track.creatorChallenge) throw new Error('Saved challenge signature is invalid.')
  const source = { ...parsed.track, signedSource: parsed.signedSource,
    ...(parsed.signedChallengeSource ? { signedChallengeSource: parsed.signedChallengeSource } : {}) }
  if (!await findCanonicalChallengeTrack(source, [canonical], await localSigner?.())) throw new Error('Saved challenge course changed.')
  const selected = selectReceivedChallenge(canonical, source, origin)
  const locked = friendChallengeSetup(selected)
  if (!locked || Object.entries(locked).some(([key, value]) => race.setup[key as keyof typeof race.setup] !== value)) {
    throw new Error('Saved challenge conditions changed.')
  }
  return selected
}
