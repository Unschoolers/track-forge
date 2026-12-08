export interface InboxChallengeOrigin {
  readonly id: string
  readonly owner: string
}

export function inboxId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{13}:[a-f0-9]{64}$/.test(value)
}

/** Only a stored signed imported ghost may carry local inbox routing metadata. */
export function decodeInboxChallengeOrigin(track: Record<string, unknown>, hasGhost: boolean): InboxChallengeOrigin | undefined {
  if (track.origin !== 'imported' || !hasGhost || typeof track.signedSource !== 'string') return undefined
  const raw = track.inboxChallengeOrigin
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const { id, owner } = raw as Record<string, unknown>
  if (!inboxId(id) || typeof owner !== 'string' || !owner.trim() || owner.length > 256) return undefined
  return { id, owner }
}

export function sameInboxChallengeOrigin(a: InboxChallengeOrigin | undefined, b: InboxChallengeOrigin | undefined): boolean {
  return a?.id === b?.id && a?.owner === b?.owner
}
