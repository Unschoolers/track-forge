export const INBOX_RETENTION_MS = 90 * 86_400_000
export const INBOX_PAGE_SIZE = 20
export type InboxKind = 'cup-result' | 'quest-reward' | 'record-beaten' | 'track-milestone' | 'season-event'

export interface InboxMessage {
  readonly id: string
  readonly kind: InboxKind
  readonly title: string
  readonly body: string
  readonly createdAt: number
  readonly readAt: number | null
}

export interface InboxPage {
  readonly items: readonly InboxMessage[]
  /** Saturates at eight; the UI renders eight as 8+. */
  readonly unread: number
  readonly nextBefore?: string
}

export function inboxId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{13}:[a-f0-9]{64}$/.test(value)
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 9_999_999_999_999
}

export function decodeInboxMessage(value: unknown): InboxMessage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!inboxId(v.id) || !timestamp(v.createdAt) || Number(v.id.slice(0, 13)) !== v.createdAt ||
      (v.readAt !== null && (!timestamp(v.readAt) || v.readAt < v.createdAt)) ||
      (v.kind !== 'cup-result' && v.kind !== 'quest-reward' && v.kind !== 'record-beaten' &&
       v.kind !== 'track-milestone' && v.kind !== 'season-event') ||
      typeof v.title !== 'string' || !v.title.trim() || v.title.length > 100 ||
      typeof v.body !== 'string' || !v.body.trim() || v.body.length > 1000) return null
  return { id: v.id, kind: v.kind, title: v.title, body: v.body, createdAt: v.createdAt, readAt: v.readAt }
}

export function decodeInboxPage(value: unknown): InboxPage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!Array.isArray(v.items) || v.items.length > INBOX_PAGE_SIZE ||
      typeof v.unread !== 'number' || !Number.isInteger(v.unread) || v.unread < 0 || v.unread > 8) return null
  const items: InboxMessage[] = []
  for (const raw of v.items) {
    const item = decodeInboxMessage(raw)
    const previous = items.at(-1)
    if (!item || (previous && previous.id <= item.id)) return null
    items.push(item)
  }
  if (v.nextBefore !== undefined && (!inboxId(v.nextBefore) || v.nextBefore !== items.at(-1)?.id)) return null
  return { items, unread: v.unread, ...(typeof v.nextBefore === 'string' ? { nextBefore: v.nextBefore } : {}) }
}
