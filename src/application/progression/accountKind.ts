import { isPlayerId } from '@/domain/progression/playerIdentity'

export type AccountKind = 'guest' | 'registered'

/** Only numeric legacy accounts may omit a server-provided kind. */
export function decodeAccountKind(userId: unknown, kind: unknown): AccountKind | undefined {
  if (!isPlayerId(userId)) return undefined
  const numeric = /^[0-9]{1,128}$/.test(userId)
  if (kind === undefined) return numeric ? 'registered' : undefined
  if (kind === 'registered' || (kind === 'guest' && !numeric)) return kind
  return undefined
}
