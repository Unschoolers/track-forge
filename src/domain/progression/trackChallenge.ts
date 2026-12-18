import { MAX_CREATOR_GHOST_SECONDS } from '../track/creatorGhostChallenge.js'
import { normalizeDisplayName } from '../track/trackCreator.js'
import { decodeFriendAvatar, type FriendAvatar } from './friends.js'

export const DAILY_TRACK_CHALLENGE_LIMIT = 20
export const CHALLENGE_SEND_LIMIT_MESSAGE = `You've reached your daily limit of ${DAILY_TRACK_CHALLENGE_LIMIT} challenges. Try again after midnight UTC.`
export const CHALLENGE_RECEIVE_LIMIT_MESSAGE = `This friend has reached their daily limit of ${DAILY_TRACK_CHALLENGE_LIMIT} received challenges. Try again after midnight UTC.`

export const RACE_REACTIONS = { kiss: '😘', smile: '😀', cry: '😭', angry: '😡', skull: '💀', peace: '✌️', cool: '😎', taunt: '😜',
  seriously: '😒', 'brake-failure': '😱', overheated: '🥵', frozen: '🥶', 'wiggly-toes': '👣',
  'speeding-police': '🚨', 'off-the-rails': '🛤️', 'trash-talk': '📢' } as const
export type RaceReaction = keyof typeof RACE_REACTIONS
export function isRaceReaction(value: unknown): value is RaceReaction {
  return typeof value === 'string' && Object.hasOwn(RACE_REACTIONS, value)
}

/** Inbox metadata only: the signed course and replay are downloaded on explicit request. */
export interface TrackChallengeEvent {
  readonly kind: 'track-challenge'
  readonly sender: string
  readonly senderKey: string
  readonly senderAvatar?: Exclude<FriendAvatar, { starterId: string }>
  readonly senderStarterAvatar?: Extract<FriendAvatar, { starterId: string }>
  readonly trackName: string
  readonly revision: string
  readonly targetTime: number
  readonly previousTargetTime?: number
  readonly reaction?: RaceReaction
}

const hash = /^[a-f0-9]{64}$/

function validTargetTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_CREATOR_GHOST_SECONDS
}

function validPreviousTargetTime(value: unknown, target: number): value is number | undefined {
  return value === undefined || (validTargetTime(value) && value > target)
}

function validChallengeIdentity(v: Record<string, unknown>): v is Record<string, unknown> & Pick<TrackChallengeEvent, 'kind' | 'sender' | 'senderKey'> {
  return v.kind === 'track-challenge' && typeof v.sender === 'string' && normalizeDisplayName(v.sender) === v.sender &&
    typeof v.senderKey === 'string' && hash.test(v.senderKey)
}

function challengePortraits(value: Record<string, unknown>): Pick<TrackChallengeEvent, 'senderAvatar' | 'senderStarterAvatar'> | null {
  if (value.senderAvatar !== undefined && value.senderStarterAvatar !== undefined) return null
  const card = decodeFriendAvatar(value.senderAvatar)
  const starter = decodeFriendAvatar(value.senderStarterAvatar)
  if (value.senderAvatar !== undefined && (!card || 'starterId' in card)) return null
  if (value.senderStarterAvatar !== undefined && (!starter || !('starterId' in starter))) return null
  return { ...(card && 'car' in card ? { senderAvatar: card } : {}), ...(starter && 'starterId' in starter ? { senderStarterAvatar: starter } : {}) }
}

export function decodeTrackChallengeEvent(value: unknown): TrackChallengeEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!validChallengeIdentity(v) ||
      typeof v.trackName !== 'string' || !v.trackName.trim() || v.trackName.length > 128 ||
      typeof v.revision !== 'string' || !hash.test(v.revision) ||
      !validTargetTime(v.targetTime)) return null
  const portraits = challengePortraits(v)
  if (!portraits) return null
  if (!validPreviousTargetTime(v.previousTargetTime, v.targetTime)) return null
  if (v.reaction !== undefined && !isRaceReaction(v.reaction)) return null
  return { kind: v.kind, sender: v.sender, senderKey: v.senderKey, ...portraits, trackName: v.trackName,
    revision: v.revision, targetTime: v.targetTime, ...(v.previousTargetTime === undefined ? {} : { previousTargetTime: v.previousTargetTime }),
    ...(v.reaction === undefined ? {} : { reaction: v.reaction }) }
}
