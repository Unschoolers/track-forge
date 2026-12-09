import { CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE } from '@/domain/progression/trackChallenge'
import { CloudHttpError } from './cloudHttp'

// Only documented, player-facing API messages may cross the HTTP boundary.
const messages: Readonly<Record<number, readonly string[]>> = {
  400: ['A race-ready signed track with a saved ghost is required.', 'Invalid track challenge or community policy.',
    'Invalid challenge reply.', 'Beat the original ghost on the same track, car, laps and race conditions before replying.'],
  404: ['Player unavailable.', 'Player unavailable for challenges.', 'Choose an accepted friend.', 'Friendship unavailable.', 'Challenge unavailable.'],
  409: ['Choose your registered player name first.', 'Challenge changed. Retry.'],
  413: ['Track challenge is too large.', 'Request too large.', 'Compressed content exceeds the cloud document size limit.'],
  429: [CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE,
    'Daily challenge limit reached. Try tomorrow.', 'This player cannot receive more challenges today.'],
}
class ChallengeRejection extends Error {}

export const isChallengeRoute = (path: string) => path === 'inbox/challenges' || path.startsWith('inbox/challenges/')

export async function readChallengeRejection(response: Response): Promise<Error | undefined> {
  const allowed = messages[response.status]
  if (!allowed) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  if (!body || typeof body !== 'object' || !('error' in body) || typeof body.error !== 'string' || !allowed.includes(body.error)) return undefined
  return new ChallengeRejection(body.error)
}

export function challengeDeliveryMessage(error: unknown): string {
  if (error instanceof CloudHttpError) {
    if (error.cause instanceof ChallengeRejection) return error.cause.message
    if (error.status === 429) return 'Too many requests. Try again later.'
    if (error.status === 413) return 'This track and ghost are too large to send.'
    if (error.category === 'network' || error.category === 'timeout') return 'Connection interrupted. Check your connection and retry.'
    if (error.category === 'not-found' || error.category === 'denied') return 'Challenge unavailable. Check your friendship and try again.'
    if (error.category === 'server') return 'Challenge service temporarily unavailable. Try again later.'
    return error.message
  }
  return 'Could not send challenge. Check your account and retry.'
}
