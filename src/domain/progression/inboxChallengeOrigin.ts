export interface InboxChallengeOrigin {
  readonly id: string
  readonly owner: string
}

export function inboxId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{13}:[a-f0-9]{64}$/.test(value)
}

/** The inbox list uses an exclusive, descending ID cursor. Its immediate
 * lexical successor lets a notification locate even an older read message. */
export function inboxCursorAfter(id: string): string | undefined {
  if (!inboxId(id)) return undefined
  const timestamp = id.slice(0, id.indexOf(':'))
  const hash = id.slice(timestamp.length + 1)
  const next = (BigInt(`0x${hash}`) + 1n).toString(16)
  if (next.length <= hash.length) return `${timestamp}:${next.padStart(hash.length, '0')}`
  const nextTime = String(Number(timestamp) + 1).padStart(timestamp.length, '0')
  return nextTime.length === timestamp.length ? `${nextTime}:${'0'.repeat(hash.length)}` : undefined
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
