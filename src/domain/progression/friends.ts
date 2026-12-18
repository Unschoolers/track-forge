import { normalizeDisplayName } from '../track/trackCreator.js'
import { isCarId, type CarId } from '../carId.js'
import { RACER_CARD_RARITIES, type RacerCardRarity } from './racerCards.js'
import { isPlayerReference } from './playerReference.js'

export const MAX_FRIENDS = 100
export const FRIEND_REQUEST_MS = 30 * 86_400_000
export type FriendState = 'incoming' | 'outgoing' | 'accepted'
export type FriendAction = 'accept' | 'decline' | 'remove' | 'block'
export interface FriendAvatar { readonly car: CarId; readonly rarity: RacerCardRarity }
export interface Friend {
  readonly id: string
  readonly name: string
  readonly state: FriendState
  readonly lastActiveDay?: number
  readonly avatar?: FriendAvatar
  readonly playerReference?: string
}
export interface FriendRequestEvent { readonly kind: 'friend-request'; readonly sender: string; readonly relationshipId: string }
export function relationshipId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
}
export function friendAction(value: unknown): value is FriendAction {
  return value === 'accept' || value === 'decline' || value === 'remove' || value === 'block'
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function name(value: unknown): value is string {
  return typeof value === 'string' && normalizeDisplayName(value) === value
}
export function decodeFriendAvatar(value: unknown): FriendAvatar | undefined {
  if (!object(value) || !isCarId(value.car)) return undefined
  const rarity = RACER_CARD_RARITIES.find(item => item === value.rarity)
  return rarity ? { car: value.car, rarity } : undefined
}
export function decodeFriendRequest(value: unknown): FriendRequestEvent | null {
  return object(value) && value.kind === 'friend-request' && name(value.sender) && relationshipId(value.relationshipId)
    ? { kind: 'friend-request', sender: value.sender, relationshipId: value.relationshipId } : null
}
function validPlayerReference(value: unknown, state: FriendState): boolean {
  return value === undefined || (state === 'accepted' && isPlayerReference(value))
}
export function decodeFriend(value: unknown): Friend | null {
  if (!object(value) || !relationshipId(value.id) || !name(value.name)) return null
  const state = value.state
  if (state !== 'accepted' && state !== 'incoming' && state !== 'outgoing') return null
  const picture = decodeFriendAvatar(value.avatar)
  const day = value.lastActiveDay
  const reference = value.playerReference
  if (!validPlayerReference(reference, state)) return null
  if (value.avatar !== undefined && (!picture || state !== 'accepted')) return null
  if (day !== undefined && (state !== 'accepted' || typeof day !== 'number' || !Number.isSafeInteger(day) || day < 0)) return null
  return { id: value.id, name: value.name, state, ...(picture ? { avatar: picture } : {}),
    ...(typeof day === 'number' ? { lastActiveDay: day } : {}), ...(typeof reference === 'string' ? { playerReference: reference } : {}) }
}
export function decodeFriends(value: unknown): readonly Friend[] | null {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > MAX_FRIENDS) return null
  const result: Friend[] = []
  const ids = new Set<string>()
  for (const item of value.items) {
    const friend = decodeFriend(item)
    if (!friend || ids.has(friend.id)) return null
    ids.add(friend.id)
    result.push(friend)
  }
  return result
}
