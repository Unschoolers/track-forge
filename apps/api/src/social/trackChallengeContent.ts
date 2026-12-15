import { HTTP_STATUS } from '../http/httpStatus.js'
import { beatsGhost, decodeCreatorGhostChallenge, matchesChallengeSettings } from '../../../../src/domain/track/creatorGhostChallenge.js'
import { decodeTrackChallengeEvent, type TrackChallengeEvent } from '../../../../src/domain/progression/trackChallenge.js'
import { encodeContent, ensureDocumentFits } from '../infrastructure/compressedContent.js'
import { HttpError } from '../http/http.js'
import { validatePublication } from '../tracks/publicationValidation.js'
import { creatorSafetyKey } from '../moderation/publicContentSafety.js'
import { MAX_TRACK_BYTES, MAX_TRACK_CHARS } from '../tracks/trackBackup.js'

/** No caller-supplied display name, target time or revision is trusted.
 * The signature proves content integrity, not a verified competitive result. */
export async function prepareTrackChallenge(senderId: string, senderName: string, content: string,
  validate: typeof validatePublication = validatePublication) {
  if (content.length > MAX_TRACK_CHARS || Buffer.byteLength(content, 'utf8') > MAX_TRACK_BYTES)
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Track challenge is too large.')
  const validation = await validate(content)
  if (!validation.valid || !validation.signatureVerified || !validation.creatorGhostVerified)
    throw new HttpError(HTTP_STATUS.badRequest, 'A race-ready signed track with a saved ghost is required.')
  const event: TrackChallengeEvent | null = decodeTrackChallengeEvent({
    kind: 'track-challenge', sender: senderName, senderKey: creatorSafetyKey(senderId),
    trackName: validation.track.name.trim().slice(0, 128), revision: validation.revision,
    targetTime: validation.track.creatorChallenge?.time,
  })
  if (!event) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid track challenge metadata.')
  const prepared = { event, payload: encodeContent(content, MAX_TRACK_BYTES) }
  ensureDocumentFits(prepared)
  return prepared
}

/** The reply must reference the exact signed course and lap count of the received challenge.
 * Publication validation independently verifies the new signature before delivery. */
export function assertWinningChallengeReply(source: string, content: string, targetTime: number): void {
  function envelope(raw: string): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(raw)
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
    } catch { /* Invalid external JSON is rejected below. */ }
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid challenge reply.')
  }
  const original = envelope(source)
  const reply = envelope(content)
  const root = typeof original.original === 'string' ? original.original : source
  const track = original.track
  const target = decodeCreatorGhostChallenge(original.creatorChallenge ??
    (track && typeof track === 'object' ? (track as Record<string, unknown>).creatorChallenge : undefined))
  const ghost = decodeCreatorGhostChallenge(reply.creatorChallenge)
  if (reply.format !== 'trackforge-track-reply' || reply.original !== root || !target || !ghost ||
      !matchesChallengeSettings(target, ghost) || !beatsGhost(ghost.time, targetTime))
    throw new HttpError(HTTP_STATUS.badRequest, 'Beat the original ghost on the same track, car, laps and race conditions before replying.')
}
